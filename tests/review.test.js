import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { conflictPatchFormat, nextDiffCell, review, reviewDiffRows, reviewSession } from '../src/ui/review.js';
import { workbenchSession } from '../src/ui/workbench.js';

function withRepository(check) {
  const path = mkdtempSync(join(tmpdir(), 'gitcontrol-review-'));
  const git = (...args) => execFileSync('git', ['-C', path, ...args], {encoding:'utf8'});
  try {
    git('init', '-q', '-b', 'main');
    git('config', 'user.name', '审阅验证');
    git('config', 'user.email', 'review@example.invalid');
    git('config', 'commit.gpgsign', 'false');
    check(path, git);
  } finally {
    rmSync(path, {recursive:true, force:true});
  }
}

test('筛选重命名的旧路径时，提交清单保留同一文件的两组实际改动', () => {
  withRepository((path, git) => {
    writeFileSync(join(path, 'Before.md'), '原文\n');
    git('add', 'Before.md');
    git('commit', '-qm', '加入文档');
    git('mv', 'Before.md', 'After.md');
    writeFileSync(join(path, 'After.md'), '原文\n补充说明\n');

    const [rename, old, renamed] = git('diff', '--cached', '--name-status', '-M', '-z').split('\0');
    const [modified] = git('diff', '--name-only', '-z').split('\0');
    assert.equal(rename, 'R100');
    assert.equal(conflictPatchFormat({raw:git('diff', '--cached', '-M'), kind:'patch', lines:[]}, 'staged'), '');
    const selected = [{group:'staged', path:renamed, old}, {group:'unstaged', path:modified}];
    const view = review();
    view.s = {...workbenchSession(), ...reviewSession(), selected};
    // Alpine needs a boolean here: an undefined bound value can set the disabled attribute.
    assert.equal(view.s.commitBusy || view.s.commitUncertain, false);
    view.s.review.query = '  BEFORE  ';
    assert.deepEqual(view.reviewSelection.map(item => item.file), selected);
    assert.deepEqual(view.reviewSelection.map(item => item.hidden), [false, true]);
    assert.equal(view.reviewHiddenCount, 1);
    for (const guard of ['commitBusy', 'commitUncertain']) {
      view.s[guard] = true;
      view.removeReviewSelection(selected[1]);
      assert.equal(view.s.selected.length, 2);
      view.s[guard] = false;
    }
    view.s.review.query = 'after';
    assert.equal(view.reviewHiddenCount, 0);
  });
});

test('120 行新增文件在统一和并排视图均只有一个键盘起点，方向键不会走进空侧', () => {
  withRepository((path, git) => {
    const file = join(path, '长文档.md');
    writeFileSync(file, Array.from({length:120}, (_, i) => '段落 ' + (i + 1) + '\n').join(''));
    assert.match(git('status', '--porcelain=v1', '--', '长文档.md'), /^\?\?/);
    const lines = readFileSync(file, 'utf8').trimEnd().split('\n').map((text, i) => ({old:null, new:i+1, text, kind:'add'}));
    for (const layout of ['unified', 'split']) {
      const rows = reviewDiffRows({kind:'new', lines}, layout);
      assert.deepEqual(rows.filter(row => row.firstLine).map(row => row.right.new), [1]);
      let cell = {index:0, side:'right'};
      for (let i = 1; i < lines.length; i++) cell = nextDiffCell(rows, cell.index, cell.side, 'ArrowDown');
      assert.equal(rows[cell.index][cell.side].new, 120);
      assert.equal(nextDiffCell(rows, cell.index, cell.side, 'ArrowLeft'), null);
      assert.equal(nextDiffCell(rows, cell.index, cell.side, 'ArrowDown'), null);
      assert.deepEqual(nextDiffCell(rows, cell.index, cell.side, 'ArrowUp'), {index:118, side:'right'});
    }
  });
});

test('按 Git 实际输出区分普通文本冲突、修改与删除冲突和二进制新增冲突', () => {
  withRepository((path, git) => {
    const commit = message => {
      git('add', '-A');
      git('commit', '-qm', message);
    };
    writeFileSync(join(path, 'guide.md'), '原文\n');
    writeFileSync(join(path, 'removed.md'), '原文\n');
    commit('初始文档');
    git('switch', '-qc', 'topic');
    writeFileSync(join(path, 'guide.md'), '主题修改\n');
    writeFileSync(join(path, 'asset.bin'), Buffer.from([0, 1]));
    git('rm', 'removed.md');
    commit('调整主题文档与附件');
    git('switch', '-q', 'main');
    writeFileSync(join(path, 'guide.md'), '主线修改\n');
    writeFileSync(join(path, 'removed.md'), '保留的主线内容\n');
    writeFileSync(join(path, 'asset.bin'), Buffer.from([0, 2]));
    commit('更新主线文档与附件');
    const merge = spawnSync('git', ['-C', path, 'merge', '--no-edit', 'topic']);
    assert.equal(merge.status, 1);
    const raw = git('diff', '--', 'guide.md');
    assert.match(raw, /^diff --cc /m);
    assert.equal(conflictPatchFormat({raw, kind:'patch', lines:[]}, 'conflict'), '原始合并补丁');
    const removed = git('diff', '--', 'removed.md');
    assert.match(removed, /^\* Unmerged path removed.md/);
    assert.equal(conflictPatchFormat({raw:removed, kind:'patch', lines:[]}, 'conflict'), '冲突信息');
    const binary = git('diff', '--', 'asset.bin');
    assert.match(binary, /Binary files differ/);
    assert.equal(conflictPatchFormat({raw:binary, kind:'binary', lines:[]}, 'conflict'), '二进制冲突');
    const ours = git('diff', '--ours', '--', 'guide.md');
    assert.match(ours, /^@@ /m);
    assert.equal(conflictPatchFormat({raw:ours, kind:'patch', lines:ours.split('\n').filter(l => /^\+[^+]/.test(l))}, 'conflict'), '');
    assert.equal(conflictPatchFormat({raw:'', kind:'new', lines:[]}, 'untracked'), '');
  });
});
