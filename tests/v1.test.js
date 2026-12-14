import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync, rmSync, writeFileSync, readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {buildReport,dateKey,period,sortProjects} from '../src/ui/dashboard.js';
import {revisionInput,revisionNotes} from '../src/ui/revisions.js';
import {auditInput,reviewLinks} from '../src/ui/analysis.js';

test('真实 Git 项目按时间、置顶和改动排序，日期端点和分支标签可用于报告与比较',()=>{
  const root=mkdtempSync(join(tmpdir(),'gc-report-'));
  const git=(...args)=>execFileSync('git',['-C',root,...args],{encoding:'utf8'}).trim();
  try{
    git('init','-q','-b','main');
    git('config','user.name','验收');git('config','user.email','test@localhost');
    git('config','commit.gpgsign','false');
    const path='说明.md';
    const commit=text=>{
      writeFileSync(join(root,path),text+'\n');
      git('add','--',path);git('commit','-qm',text);
      const [sha,ts,author,subject]=git('log','-1','--format=%H%x00%ct%x00%an%x00%s').split('\0');
      return {sha,ts:+ts,author,subject};
    };
    const a=commit('新建说明');git('tag','v1');
    const b=commit('更新说明');
    const repo={tags:[{name:'v1',oid:git('rev-parse','v1')}],local:[{name:'main',oid:git('rev-parse','main')}]};
    const s={all:[a,b],repo};
    assert.equal(revisionInput(s,'v1'),a.sha);
    assert.equal(revisionInput(s,'main'),b.sha);
    assert.equal(revisionInput(s,b.sha.slice(0,10)),b.sha);
    assert.throws(()=>revisionInput(s,'-p'));
    const [plus,minus,file]=git('diff','--numstat',a.sha,b.sha).split('\t');
    const notes=revisionNotes(a.sha,b.sha,{files:[{path:file,kind:'M',plus,minus}],subjects:git('log','--oneline',a.sha+'..'+b.sha).split('\n')});
    assert.match(notes,/新增 1 行，删除 1 行/);
    assert.match(notes,/更新说明/);
    const day=dateKey(new Date(b.ts*1000)),range=period(day,7);
    assert.ok(range.from<=b.ts&&range.to>b.ts);
    const rows=sortProjects([{name:'说明',last:b.ts,displayName:'说明',entries:[a,b]},{name:'空目录',pinned:true,entries:[]}],'all','');
    assert.equal(rows[0].name,'空目录');
    const report=buildReport(rows,range.days);
    assert.equal(report.total,2);
    assert.match(report.text,/新建说明/);
    assert.equal(period('2024-03-01',7).days.at(-2),'2024-02-29');
    assert.throws(()=>period('',7));
    const source=readFileSync(join(root,path),'utf8');
    const input={file:{path},patch:{lines:[{new:1,text:source,kind:'add'}]}};
    assert.match(auditInput([input]).body,/F1 .*说明.md/);
    assert.equal(reviewLinks('[F1:1] [F1:1] [F2:1]',[input.file]).length,1);
    writeFileSync(join(root,'.env'),'password=not-a-real-credential\n');
    const secret={file:{path:'.env'},patch:{lines:[{new:1,text:readFileSync(join(root,'.env'),'utf8'),kind:'add'}]}};
    const audit=auditInput([secret]);
    assert.ok(audit.alerts.length);assert.doesNotMatch(audit.body,/not-a-real/);
  }finally{rmSync(root,{recursive:true,force:true});}
});
