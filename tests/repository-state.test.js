import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join, basename } from 'node:path';
import { tmpdir } from 'node:os';
import { projectLocations, workspaceSearchHits } from '../src/ui/project-locations.js';
import { beginComparison, isChangeSelected, unchangedSelection } from '../src/ui/repository-state.js';

function repository(t) {
  const root = mkdtempSync(join(tmpdir(), 'gitcontrol-workspace-'));
  t.after(() => rmSync(root, {recursive:true, force:true}));
  const run = (args, input) => execFileSync('git', ['-C', root, ...args], {
    input, encoding:'utf8', stdio:['pipe','pipe','pipe'], maxBuffer:8*1024*1024
  }).trimEnd();
  const git = (...args) => run(args);
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', '测试');
  git('config', 'user.email', 'qa@example.invalid');
  git('config', 'commit.gpgsign', 'false');
  writeFileSync(join(root, '文档.md'), '第一版\n');
  git('add', '.');
  git('commit', '-qm', '更新 main 文档');
  return {root, git, run};
}

test('共同路径占满 12 项时，当前仓库优先匹配分支和提交，所有项目优先匹配提交哈希', t => {
  const {root, git} = repository(t);
  const sha = git('rev-parse', 'HEAD');
  const projects = Array.from({length:14}, (_, i) => {
    const path = join(root, 'main', sha, 'project-' + i);
    mkdirSync(path, {recursive:true});
    git('-C', path, 'init', '-q', '-b', 'main');
    return {id:String(i), path, name:basename(path)};
  });
  const commit = {sha, subject:git('log', '-1', '--format=%s')};
  const view = {
    query:'main', searchScope:'project', listedProjects:projectLocations(projects),
    refs:[{name:git('branch', '--show-current'), kind:'local'}], s:{all:[commit]}
  };
  let hits = workspaceSearchHits(view);
  assert.equal(hits.length, 12);
  assert.equal(hits[0].ref.name, 'main');
  assert.equal(hits[1].commit.sha, sha);
  view.query = '';
  assert.ok(workspaceSearchHits(view).every(hit => hit.project));
  view.query = sha.slice(0, 8).toUpperCase();
  assert.equal(workspaceSearchHits(view)[0].commit.sha, sha);
  view.searchScope = 'all';
  view.crossHits = [{commit, path:root, key:root+'/'+sha, repository:{projectId:'current'}}];
  hits = workspaceSearchHits(view);
  assert.equal(hits.length, 12);
  assert.equal(hits[0].commit.sha, sha);
  view.query = 'project-13';
  view.crossHits = [];
  assert.equal(workspaceSearchHits(view)[0].project, '13');
});

test('真实 Git 比较报错后同一目标能重试，旧响应不会清除新一轮结果', t => {
  const {root, git} = repository(t);
  const base = git('rev-parse', 'HEAD');
  git('commit', '--allow-empty', '-qm', '后续修改');
  const head = git('rev-parse', 'HEAD');
  const targets = [['main', head, base]];
  const state = {};
  const first = beginComparison(state, targets);
  assert.equal(beginComparison(state, targets), undefined);
  const compare = request => request.pairs.map(([a,b]) =>
    git('rev-list', '--left-right', '--count', a+'...'+b).split(/\s+/).map(Number));
  const dir = join(root, '.git'), moved = join(root, 'git-offline');
  // Isolate this repository from any possible parent during the failed read.
  const offline = execFileSync('git', ['-C', root, 'rev-parse', '--absolute-git-dir'], {encoding:'utf8'}).trim();
  assert.equal(basename(offline), '.git');
  renameSync(dir, moved);
  try { compare(first); } catch (error) { first.fail(error); }
  finally { renameSync(moved, dir); }
  assert.equal(state.comparisonKey, null);
  assert.match(state.comparisonError, /git/i);
  const retry = beginComparison(state, targets);
  retry.succeed(compare(retry));
  assert.deepEqual(state.counts.main, [1, 0]);
  assert.equal(state.comparisonError, '');
  beginComparison(state, [['main', base, head]]);
  const latest = beginComparison(state, targets);
  latest.succeed(compare(latest));
  first.fail('过期');
  assert.equal(state.comparisonKey, JSON.stringify(targets));
  assert.equal(state.comparisonError, '');
  assert.deepEqual(state.counts.main, [1, 0]);
});

test('一万个索引条目按分组、路径、版本保留选择，并维持勾选顺序', t => {
  const {run, git} = repository(t);
  const oid = git('rev-parse', 'HEAD:文档.md');
  const paths = Array.from({length:10000}, (_, i) => '目录/文件-' + i + '.md');
  run(['update-index', '--index-info'], paths.map(path => '100644 '+oid+'\t'+path+'\n').join(''));
  const selected = git('diff', '--cached', '--name-only', '-z').split('\0').filter(Boolean)
    .map(path => ({path, group:'staged', stamp:oid})).reverse();
  assert.equal(selected.length, 10000);
  const files = selected.slice(2);
  files.push({...selected[0], group:'unstaged'}, {...selected[1], stamp:run(['hash-object','-w','--stdin'], '变更')});
  const kept = unchangedSelection(selected, files);
  assert.deepEqual(kept, selected.slice(2));
  assert.ok(kept.every(file => isChangeSelected(kept, file)));
  assert.equal(isChangeSelected(kept, selected[0]), false);
  assert.equal(isChangeSelected(kept, {...kept[0], group:'unstaged'}), false);
});
