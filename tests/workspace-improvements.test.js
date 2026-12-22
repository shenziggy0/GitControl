import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {analysisPayload, auditInput, hasSensitiveText, protectedPath} from '../src/ui/analysis.js';
import {boardCounts, buildReport, dateKey, reportPreview, sortProjects} from '../src/ui/dashboard.js';
import {workspaceSearchHits} from '../src/ui/project-locations.js';

function repository(t){
  const root=mkdtempSync(join(tmpdir(),'gc-board-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const git=(...args)=>execFileSync('git',['-C',root,...args],{encoding:'utf8'}).trim();
  git('init','-q','-b','main');
  git('config','user.name','测试作者');
  git('config','user.email','example@example.invalid');
  git('config','commit.gpgsign','false');
  writeFileSync(join(root,'readme.md'),'第一行\n');
  git('add','readme.md');
  git('commit','-qm','初始提交');
  return {root,git};
}

test('同组筛选保留失败与未知状态计数，父目录、仅本地和无上游不冒充未核对',()=>{
  const rows=[
    {name:'主项目',group:'工具',status:{kind:'git',source:'tracking',files:3,ahead:1}},
    {name:'未核对',group:'工具',status:{kind:'git',source:'unknown',files:0,ahead:null}},
    {name:'失效',group:'工具',error:'目录已移动'},
    {name:'文件夹',group:'工具',status:{kind:'folder',source:'unknown'}},
    {name:'仅本地',group:'工具',status:{kind:'git',source:'local'}},
    {name:'无上游',group:'工具',status:{kind:'git',source:'no_upstream'}},
    {name:'其他',group:'学习',error:'无法访问'}
  ];
  const counts=Object.fromEntries(boardCounts(rows,'工具').map(f=>[f.key,f.count]));
  assert.deepEqual(counts,{all:6,favorite:0,failed:1,unknown:1,ahead:1,changed:1});
  assert.equal(sortProjects(rows,'all','工具')[0].name,'失效');
  assert.deepEqual(sortProjects(rows,'unknown','工具').map(r=>r.name),['未核对']);
  assert.equal(sortProjects(rows,'failed','学习')[0].name,'其他');
});

test('关联工作树按共享 Git 目录和提交号去重，保留其他独立仓库与作者筛选',t=>{
  const {root,git}=repository(t);
  git('worktree','add','--detach',join(root,'linked'),'HEAD');
  git('clone','--local','-q',root,join(root,'separate'));
  const rows=['.','linked','separate'].map(dir=>{
    const common=git('-C',dir,'rev-parse','--path-format=absolute','--git-common-dir');
    const [sha,ts,author,subject]=git('-C',dir,'log','-1','--format=%H%x00%ct%x00%an%x00%s').split('\0');
    return {displayName:dir,common,entries:[{sha,ts:Number(ts),author,subject}]};
  });
  const days=[dateKey(new Date(rows[0].entries[0].ts*1000))];
  assert.equal(buildReport(rows,days).total,3);
  const result=buildReport(rows,days,{author:'测试作者',dedupe:true});
  assert.equal(result.total,2);
  assert.equal(result.duplicates,1);
  assert.equal(buildReport(rows,days,{author:'其他作者'}).total,0);
  assert.ok(!result.text.includes(root));
  assert.ok(!result.preview.text.includes(root));
});

test('AI 报告在不同项目间轮流分配整行，列出遗漏、失败和受限项目',()=>{
  const first={name:'长项目',lines:Array.from({length:2000},(_,i)=>i+' 行内容'.repeat(12))};
  const last={name:'短项目',lines:['最终提交']};
  const preview=reportPreview('报告',[first,last]);
  assert.ok([...preview.text].length<=30000);
  assert.ok(preview.text.endsWith('最终提交'));
  assert.match(preview.coverage,/部分记录 长项目/);
  assert.match(reportPreview('报告',[first,last],30).coverage,/未包含 长项目/);
  const report=buildReport([{displayName:'缺失',error:'未读'},{displayName:'受限',more:true,entries:[]}],['2026-01-01']);
  assert.match(report.coverage,/成功读取 1 \/ 2/);
  assert.match(report.coverage,/缺失/);
  assert.match(report.coverage,/受限/);
  assert.ok(report.preview.incomplete);
});

test('提交说明与审查对真实 Git 差异使用相同检查，截断后不破坏 Unicode 字符',t=>{
  const {root,git}=repository(t);
  const addedLine=()=>{
    const line=git('diff','--','readme.md').split('\n').find(l=>l.startsWith('+')&&!l.startsWith('+++'));
    return {file:{path:'readme.md',group:'unstaged'},patch:{lines:[{new:2,kind:'add',text:line.slice(1)}]}};
  };
  writeFileSync(join(root,'readme.md'),'第一行\n'+'🌊'.repeat(2500)+'\n');
  const excerpt=auditInput([addedLine()],true);
  assert.ok(excerpt.incomplete);
  assert.equal([...excerpt.body.split('\n')[1]].length,2200);
  assert.ok(excerpt.body.isWellFormed());
  assert.ok(protectedPath({path:'safe',old:'folder/.env.local'}));
  writeFileSync(join(root,'readme.md'),'第一行\ntoken=example-for-local-testing\n');
  const patch=addedLine();
  assert.ok(hasSensitiveText(patch.patch.lines[0].text));
  for(const draft of [true,false]){
    const report=auditInput([patch],draft);
    assert.ok(report.alerts.length);
    assert.equal(report.body,'');
  }
  const long=analysisPayload('report','前'+'🌎'.repeat(30000));
  assert.ok(long.incomplete && long.text.isWellFormed());
});

test('跨仓搜索可展开首屏之外的真实分支并单独筛选仓库',t=>{
  const {git,root}=repository(t);
  for(let i=0;i<16;i++)git('branch','topic-'+i);
  const crossHits=git('branch','--list','topic-*','--format=%(refname:short)').split('\n')
    .map(label=>({label,path:root}));
  const view={searchScope:'all',listedProjects:[],query:'topic',crossHits};
  assert.equal(workspaceSearchHits(view).length,12);
  assert.equal(workspaceSearchHits(view,Infinity).length,16);
  view.searchRepository=root;
  assert.equal(workspaceSearchHits(view,Infinity).length,16);
  view.searchRepository=join(root,'other');
  assert.equal(workspaceSearchHits(view,Infinity).length,0);
});
