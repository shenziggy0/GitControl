import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { basename, join } from 'node:path';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { projectLocations, projectSearchHits } from '../src/ui/project-locations.js';
import { workbench } from '../src/ui/workbench.js';

function openRepository(path) {
  mkdirSync(path, {recursive:true});
  const git = (...args) => execFileSync('git', ['-C', path, ...args], {encoding:'utf8'}).trim();
  git('init', '--quiet', '-b', 'main');
  return git;
}

function makeCleanTempRoot(prefix, reserved) {
  for (let i = 0; i < 20; i++) {
    const dir = mkdtempSync(join(tmpdir(), prefix));
    if (!reserved.test(basename(dir))) return dir;
    rmSync(dir, {recursive:true, force:true});
  }
  throw new Error('无法生成不含测试关键词的临时目录');
}

test('同名仓库通过最短路径区分，按完整路径和父目录查找保留输入顺序与上限', () => {
  const root = makeCleanTempRoot('gitcontrol-projects-', /api|tools|client/i);
  try {
    const suffixes = ['client/api', 'tools/api', 'mobile/tools/api', '服务目录/文档', 'archive'];
    const projects = suffixes.map((suffix, index) => {
      const git = openRepository(join(root, suffix));
      const path = git('rev-parse', '--show-toplevel');
      return {id:String(index), path, name:basename(path)};
    });
    const listed = projectLocations(projects);
    const hits = query => projectSearchHits(listed, query);
    assert.deepEqual(hits('API').map(hit => hit.project), ['0', '1', '2']);
    assert.deepEqual(hits('api').map(hit => hit.location), ['client/api', basename(root)+'/tools/api', 'mobile/tools/api']);
    assert.deepEqual(hits('TOOLS/').map(hit => hit.project), ['1', '2']);
    assert.deepEqual(hits(projects[0].path).map(hit => hit.project), ['0']);
    assert.equal(hits('服务目录')[0].project, '3');
    assert.equal(listed[4].displayName, 'archive');
    assert.equal(listed[0].displayName, 'client/api');
    assert.equal(hits('client')[0].path, projects[0].path);
    for (let i = projects.length; i < 14; i++) {
      const path = join(root, '仓库'+i);
      projects.push({id:String(i), path:openRepository(path)('rev-parse','--show-toplevel'), name:basename(path)});
    }
    assert.deepEqual(projectSearchHits(projectLocations(projects), '').map(hit => hit.project), projects.slice(0,12).map(p => p.id));
  } finally { rmSync(root, {recursive:true, force:true}); }
});

test('历史范围和当前检出分支不同时，为推送状态标记真实分支，脱离 HEAD 不显示可推送分支', () => {
  const path = mkdtempSync(join(tmpdir(), 'gitcontrol-scope-'));
  try {
    const git = openRepository(path);
    git('-c','user.name=验证','-c','user.email=qa@localhost','-c','commit.gpgsign=false','commit','--allow-empty','-qm','初始提交');
    git('branch', 'qa/history');
    const view = workbench({matches:false});
    const repo = {kind:'git', branch:git('branch','--show-current'), head:git('rev-parse','HEAD')};
    view.s = {mode:'history', repo, scope:'local/main'};
    assert.equal(view.browsingOtherScope, false);
    for (const scope of ['local/qa/history', 'all', 'remote/origin/main', 'head']) {
      view.s.scope = scope;
      assert.equal(view.browsingOtherScope, true);
      assert.equal(view.pushBranchLabel, 'main');
    }
    git('switch', '--quiet', '--detach', 'HEAD');
    repo.branch = git('branch','--show-current') || null;
    view.s.scope = 'head';
    assert.equal(view.browsingOtherScope, false);
    view.s.scope = 'local/main';
    assert.equal(view.browsingOtherScope, true);
    assert.equal(view.pushBranchLabel, '');
    view.s.mode = 'review';
    assert.equal(view.browsingOtherScope, false);
  } finally { rmSync(path, {recursive:true, force:true}); }
});
