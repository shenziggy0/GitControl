import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,renameSync,rmSync,readdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {reportPreview} from '../src/ui/dashboard.js';
import {analysisBudget,analysisPayload,hasSensitiveText,protectedPath,bindPreview,takeApproval} from '../src/ui/analysis.js';
import {activeChildScan,beginChildScan,failChildScan,publishChildSummaries,workbenchSession} from '../src/ui/workbench.js';

test('敏感文件新旧路径、普通 JSON、转义 JSON 以及历史片段都应拦截',()=>{
  for(const path of ['.env','.env.test','conf/.env.local','nested/id_ed25519','CERT.PEM','private.key','credentials.json']){
    assert.ok(protectedPath({path}));
    assert.ok(protectedPath({path:'docs.txt',old:path}));
    assert.ok(hasSensitiveText('文件：'+path+'\n行号：3\n所选内容：示例'));
    assert.ok(hasSensitiveText('- D '+path+' +0 / -1'));
  }
  for(const key of ['token','password','API_KEY','apiKey','client_secret','accessToken','authorization']){
    const line=JSON.stringify({[key]:'合成值'});
    assert.ok(hasSensitiveText(line));
    assert.ok(hasSensitiveText(JSON.stringify({patch:'+'+line})));
  }
  assert.ok(hasSensitiveText(String.raw`{"\u0074oken":"sample"}`));
  assert.equal(hasSensitiveText('修改文档 api_key 的字段说明'),false);
});

test('出站字符上限包含任务指令，中文和补充平面字符都按 Unicode 计数',()=>{
  for(const type of ['report','release','explain_line','audit','commit_message']){
    const result=analysisPayload(type,'🗺'.repeat(30001));
    assert.equal(Array.from(result.text).length,30000);
    assert.ok(result.incomplete && result.text.isWellFormed());
  }
});

test('显示对象和选中列表被原地更改时不可复用确认，正常确认仅可领取一次',()=>{
  for(const field of ['text','files','projectId','agent','type','unchanged']){
    const material={selected:[{path:'doc.md',stamp:'v1'}],question:'说明'};
    const task={type:'audit',agent:'offline',text:'说明',projectId:'a',files:material.selected};
    bindPreview(task,material,{id:crypto.randomUUID(),text:task.text,agent:task.agent});
    if(field==='files')task.files[0].path='other.md';
    else if(field!=='unchanged')task[field]='changed';
    const result=takeApproval(task);
    if(field==='unchanged')assert.equal(result.confirmed,'说明');
    else assert.equal(result,null);
    assert.equal(takeApproval(task),null);
  }
});

test('父目录移走导致重扫失败时保留上次清单、计数和时间，旧请求不覆盖新结果',t=>{
  const temp=mkdtempSync(join(tmpdir(),'gc-rescan-'));
  t.after(()=>rmSync(temp,{recursive:true,force:true}));
  const parent=join(temp,'work');
  mkdirSync(parent);
  execFileSync('git',['init','-q','-b','main',join(parent,'repo')]);
  const repositories=readdirSync(parent).map(relativePath=>({relativePath}));
  const result={repositories,unreadableCount:0,scanId:crypto.randomUUID()};
  const state={...workbenchSession(),discovery:{result},summaryToken:'earlier',summaryBusy:true,
    summaryTime:'11:20:30',summaries:{repo:{files:1}}};
  assert.equal(activeChildScan(state),result);
  const request=beginChildScan(state);
  assert.equal(activeChildScan(state),null);
  assert.equal(state.summaryToken,null);
  renameSync(parent,join(temp,'moved'));
  try {readdirSync(parent);} catch(error){failChildScan(state,request,error);}
  assert.match(state.discovery.error,/ENOENT/);
  assert.equal(publishChildSummaries(state,'earlier',{}),false);
  assert.equal(state.discovery.result,result);
  assert.equal(activeChildScan(state),null);
  assert.equal(state.summaries.repo.files,1);
  assert.equal(state.summaryTime,'11:20:30');
  assert.equal(state.summaryBusy,false);
  const retry=beginChildScan(state);
  failChildScan(state,request,'迟到的响应');
  assert.equal(state.discovery,retry);
  assert.equal(state.discovery.error,'');
  state.discovery={busy:false,result:{...result,scanId:crypto.randomUUID()},error:''};
  assert.notEqual(activeChildScan(state).scanId,result.scanId);
  state.summaryToken='newer';
  assert.equal(publishChildSummaries(state,'earlier',{}),false);
  assert.equal(publishChildSummaries(state,'newer',{repo:{files:0}}),true);
  assert.equal(state.summaries.repo.files,0);
});

test('带前导空白的 JSON 及嵌套历史差异都触发拦截',()=>{
  for(const key of ['api_key','accessToken','password','secret','client_secret','authorization']){
    for(const space of [' ', '   ', '\t','\n','　','\u00a0']){
      const line=JSON.stringify({[key]:space+'sample'});
      assert.equal(hasSensitiveText(line),true);
      assert.equal(hasSensitiveText(JSON.stringify({diff_excerpts:[{patch:'+'+line}]})),true);
    }
  }
  assert.equal(hasSensitiveText('{"token":""}'),false);
});

test('报告先给指令和截断提示留足空间，临界行只会整条保留或整条舍弃',()=>{
  const first='- 第一条 (abcdef1)';
  const prefix='报告\n\n## A\n'+first+'\n';
  const marker=' (abc1234)';
  const room=analysisBudget('report')-Array.from(prefix+marker).length;
  for(const extra of [-1,0,1,50,500]){
    const last='🌍'.repeat(room+extra)+marker;
    const preview=reportPreview('报告',[{name:'A',lines:[first,last]}]);
    const payload=analysisPayload('report',preview.text,preview.incomplete);
    assert.ok(Array.from(payload.text).length<=30000);
    assert.ok(payload.text.endsWith(preview.text));
    assert.ok(payload.text.isWellFormed());
    assert.equal(preview.incomplete,extra>0);
    if(extra>0){
      assert.ok(payload.text.endsWith(first));
      assert.ok(!payload.text.includes('🌍'));
      assert.match(preview.coverage,/部分记录 A/);
    }else assert.ok(payload.text.endsWith(last));
  }
});
