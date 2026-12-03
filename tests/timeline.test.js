import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  beginTimelineNavigation, branchHistory, commitForVisit, filterHistory, finishTimelineLookup,
  tagStations, timelineSession, timelineVisit
} from '../src/ui/timeline.js';

test('按真实引用过滤合并历史，标签与短号跨过第 60 条仍能定位', () => {
  const path = mkdtempSync(join(tmpdir(), 'gitcontrol-timeline-'));
  const git = (...args) => execFileSync('git', ['-C', path, ...args], { encoding: 'utf8' }).trim();
  try {
    git('init', '-q', '-b', 'main');
    git('config', 'user.email', 'test@example.invalid');
    git('config', 'user.name', '时间线验证');
    git('config', 'commit.gpgsign', 'false');
    git('commit', '-q', '--allow-empty', '-m', '初始版本');
    const root = git('rev-parse', 'HEAD');
    git('tag', 'v1', root);
    git('tag', '首版', root);
    git('checkout', '-qb', 'side');
    git('commit', '-q', '--allow-empty', '-m', '功能分支');
    const side = git('rev-parse', 'HEAD');
    git('checkout', '-q', 'main');
    for (let i=0; i<62; i++) git('commit', '-q', '--allow-empty', '-m', '主线修改 '+i);
    git('merge', '-q', '--no-ff', 'side', '-m', '合并功能');
    const head = git('rev-parse', 'HEAD');
    git('checkout', '-qb', 'independent', root);
    git('commit', '-q', '--allow-empty', '-m', '独立开发');
    const independent = git('rev-parse', 'HEAD');
    const commits = git('log', '--all', '--date-order', '--format=%H%x09%P%x09%s').split('\n').map(line => {
      const [sha, parents, subject] = line.split('\t');
      return {sha, parents, subject};
    });
    const tags = git('tag', '--format=%(refname:short)%09%(objectname)').split('\n').map(line => {
      const [name, oid] = line.split('\t');
      return {name, oid};
    });
    const branch = branchHistory(commits, head);
    assert.equal(branch.find(c => c.sha === head).parents.split(' ').length, 2);
    assert.ok(branch.find(c => c.sha === side));
    assert.ok(!branch.find(c => c.sha === independent));
    assert.ok(branch.findIndex(c => c.sha === root) >= 60);
    assert.deepEqual(filterHistory(branch, tags, '首版', false).map(c => c.sha), [root]);
    assert.deepEqual(filterHistory(branch, tags, independent.slice(0, 10), false), []);
    assert.deepEqual(filterHistory(branch, tags, '', true).map(c => c.sha), [root]);
    assert.deepEqual(tagStations(branch, tags, head).map(s => s.oid), [root, head]);
    assert.deepEqual(branchHistory(commits, side).map(c => c.sha), [side, root]);
  } finally {
    rmSync(path, { recursive:true, force:true });
  }
});

test('脱离分支的提交访问父节点后仍可回到原对象', () => {
  const path = mkdtempSync(join(tmpdir(), 'gitcontrol-timeline-back-'));
  const git = (...args) => execFileSync('git', ['-C',path,...args], {encoding:'utf8'}).trim();
  try {
    git('init','-q','-b','main');
    git('config','user.name','时间线测试');
    git('config','user.email','timeline@example.invalid');
    git('config','commit.gpgsign','false');
    git('commit','-q','--allow-empty','-m','保留的父提交');
    const parent = git('rev-parse','HEAD');
    git('checkout','-q','--detach');
    git('commit','-q','--allow-empty','-m','分离 HEAD 的子提交');
    const [sha,parents,subject] = git('log','-1','--format=%H%x09%P%x09%s').split('\t');
    git('checkout','-q','main');
    assert.equal(git('rev-list','--all'), parent);
    assert.equal(git('cat-file','-t',sha), 'commit');
    const external = {sha,parents,subject};
    const state = {
      ...timelineSession(), focusSha:sha, scope:'all', all:[{sha:parent}]
    };
    state.timeline.external = external;
    const visit = timelineVisit(state,{list:87,detail:19,focus:'parent/'+parent});
    state.timeline.external = null;
    assert.deepEqual(commitForVisit(state.all,visit), external);
    assert.equal(visit.position.focus,'parent/'+parent);
    assert.equal(commitForVisit([], {...visit,external:null}), undefined);
    git('branch','reattached',sha);
    const loadedOid = git('rev-parse','refs/heads/reattached');
    const reattached = {...external, sha:loadedOid};
    assert.equal(commitForVisit([reattached], visit), reattached);
  } finally {
    rmSync(path, {recursive:true,force:true});
  }
});

test('本地阅读动作使未完成的提交定位失效，迟到回复不能清掉下一次定位', () => {
  const {timeline} = timelineSession();
  const first = beginTimelineNavigation(timeline, 'earlier');
  beginTimelineNavigation(timeline);
  assert.equal(finishTimelineLookup(timeline, first), false);
  assert.equal(timeline.pendingOid, null);
  const latest = beginTimelineNavigation(timeline, 'latest');
  assert.equal(finishTimelineLookup(timeline, first), false);
  assert.equal(timeline.pendingOid, 'latest');
  assert.equal(finishTimelineLookup(timeline, latest), true);
  assert.equal(timeline.pendingOid, null);
});
