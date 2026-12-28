import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analysisPayload,
  bindPreview,
  hasSensitiveText,
  reviewLinks,
  takeApproval,
} from '../src/ui/analysis.js';
import { beginComparison, isChangeSelected, unchangedSelection } from '../src/ui/repository-state.js';
import {
  activeChildScan,
  beginChildScan,
  failChildScan,
  publishChildSummaries,
  workbenchSession,
} from '../src/ui/workbench.js';

function prng(seed) {
  let s = BigInt(seed);
  return () => {
    s = (s * 6364136223846793005n + 1442695040888963407n) & ((1n << 64n) - 1n);
    return Number(s >> 32n);
  };
}

test('属性测试：出站混淆凭据与边界规则在 JS/Rust 保持一致拦截', () => {
  const rand = prng(0xabcdef123456n);
  const keys = ['token', 'api_key', 'password', 'client_secret', 'accessToken'];
  for (let i = 0; i < 200; i++) {
    const key = keys[rand() % keys.length];
    const val = 's' + rand().toString(16);
    const pos = rand() % key.length;
    const cp = key.codePointAt(pos);
    const mode = rand() % 5;
    const encoded = [
      `\\u${cp.toString(16).padStart(4, '0')}`,
      `\\u005cu${cp.toString(16).padStart(4, '0')}`,
      `\\u{${cp.toString(16)}}`,
      `\\x${cp.toString(16).padStart(2, '0')}`,
      `%${cp.toString(16).padStart(2, '0')}`,
    ][mode];
    const built = [...key]
      .map((ch, idx) => {
        if (idx === pos) return encoded;
        if (rand() % 4 === 0 && /[a-z0-9_]/i.test(ch)) {
          return String.fromCharCode(ch.charCodeAt(0) + 0xfee0);
        }
        return ch;
      })
      .join('');
    assert.equal(hasSensitiveText(`{"${built}":"${val}"}`), true, `missed ${built}`);
  }
  for (const sample of [
    'see <config/prod.pem>',
    'file: .env#local',
    'path: config/credentials.toml',
    'key sk-1234567890abcde',
    'AKIAIOSFODNN7EXAMPLE',
    'glpat-1234567890abcdef1234',
    'LS0tLS1CRUdJTiBSU0EgUFJJVkFURSBLRVktLS0tLQ==',
    '{"t\\\\oken":"example"}',
  ]) {
    assert.equal(hasSensitiveText(sample), true, `missed ${sample}`);
  }
  assert.equal(hasSensitiveText('{"token":""}'), false);
  assert.equal(hasSensitiveText('修改文档 api_key 的字段说明'), false);
});

test('属性测试：analysisPayload 在任意长度和补充平面字符下不越界不破码元', () => {
  const rand = prng(0x20261228n);
  const chunks = ['a', '中', '🌍', '\n', '🗺', 'code '];
  const types = ['report', 'release', 'explain_line', 'audit', 'commit_message'];
  for (let i = 0; i < 120; i++) {
    const type = types[rand() % types.length];
    const len = [0, 1, 200, 29000, 29999, 30000, 30500][rand() % 7];
    let text = '';
    for (let j = 0; j < len; j++) text += chunks[rand() % chunks.length];
    const res = analysisPayload(type, text, rand() % 2 === 0);
    assert.ok(Array.from(res.text).length <= 30000);
    assert.ok(res.text.isWellFormed());
  }
});

test('属性测试：随机异步完成顺序下仅最新扫描和分支比较请求生效', () => {
  const rand = prng(0x99887766n);
  const state = { ...workbenchSession(), discovery: { result: { scanId: 'init', repositories: [] } } };
  const scans = [];
  for (let i = 0; i < 20; i++) {
    scans.push({ id: i, req: beginChildScan(state) });
  }
  // Shuffle completions and verify only the latest request can mutate discovery error/state.
  for (let i = scans.length - 1; i > 0; i--) {
    const j = rand() % (i + 1);
    [scans[i], scans[j]] = [scans[j], scans[i]];
  }
  for (const item of scans) {
    failChildScan(state, item.req, `err-${item.id}`);
    if (item.id === 19) assert.equal(state.discovery.error, 'err-19');
    else assert.notEqual(state.discovery.error, `err-${item.id}`);
  }
  assert.equal(activeChildScan(state), null);
  state.discovery = { busy: false, result: { scanId: 'next', repositories: [] }, error: '' };
  state.summaryToken = 'latest';
  assert.equal(publishChildSummaries(state, 'older', { a: { files: 1 } }), false);
  assert.equal(publishChildSummaries(state, 'latest', { a: { files: 2 } }), true);
  assert.equal(state.summaries.a.files, 2);

  // Out-of-order completion and retry invariants on beginComparison.
  const comp = {};
  const tickets = Array.from({ length: 15 }, (_, idx) =>
    beginComparison(comp, [[`b${idx}`, `a${idx}`, `c${idx}`]])
  );
  // Permute completions: stale succeed/fail must never overwrite latest attempt.
  const order = Array.from({ length: 15 }, (_, i) => i);
  for (let i = order.length - 1; i > 0; i--) {
    const j = rand() % (i + 1);
    [order[i], order[j]] = [order[j], order[i]];
  }
  for (const idx of order) {
    if (idx === 14) continue;
    tickets[idx].succeed([[idx, idx]]);
    tickets[idx].fail(`old-err-${idx}`);
  }
  assert.equal(comp.comparisonError, '');
  assert.deepEqual(comp.counts, {});
  tickets[14].fail('boom');
  assert.equal(comp.comparisonError, 'boom');
  const retry = beginComparison(comp, [['b14', 'a14', 'c14']]);
  assert.ok(retry, 'failed comparison must be retryable');
  retry.succeed([[3, 1]]);
  assert.deepEqual(comp.counts, { b14: [3, 1] });
});

test('属性测试：reviewLinks 去重且永不返回越界文件引用', () => {
  const rand = prng(0x424242n);
  const files = [{ path: 'a.js' }, { path: 'b.js' }, { path: 'c.js' }];
  for (let i = 0; i < 60; i++) {
    const parts = Array.from({ length: 20 }, () => `[F${rand() % 6}:${rand() % 50}]`);
    const links = reviewLinks(parts.join(' '), files);
    const seen = new Set();
    for (const link of links) {
      assert.ok(files.includes(link.file));
      const key = `${link.file.path}:${link.line}`;
      assert.equal(seen.has(key), false);
      seen.add(key);
    }
  }
});

test('属性测试：bindPreview/takeApproval 仅在完全未篡改时单次成功', () => {
  const rand = prng(0x13579bn);
  for (let i = 0; i < 80; i++) {
    const material = { selected: [{ path: `f${i}.js`, stamp: 's1' }], question: 'q' };
    const task = { type: 'audit', agent: 'codex', text: 'q', projectId: 'p1', files: material.selected };
    bindPreview(task, material, { id: `id-${i}`, text: 'q', agent: 'codex' });
    const tamper = rand() % 5;
    if (tamper === 1) task.text = 'q!';
    if (tamper === 2) task.agent = 'claude';
    if (tamper === 3) task.files[0].stamp = 's2';
    if (tamper === 4) task.projectId = 'p2';
    const got = takeApproval(task);
    if (tamper === 0) assert.equal(got?.confirmed, 'q');
    else assert.equal(got, null);
    assert.equal(takeApproval(task), null);
  }
});

test('属性测试：unchangedSelection 与 isChangeSelected 保持索引与版本一致性', () => {
  const rand = prng(0x77771111n);
  for (let round = 0; round < 60; round++) {
    const files = Array.from({ length: 40 }, (_, idx) => ({
      group: idx % 2 === 0 ? 'staged' : 'unstaged',
      path: `dir/file-${idx % 20}.js`,
      stamp: `v${rand() % 3}`,
    }));
    const selected = files
      .filter(() => rand() % 3 === 0)
      .map(f => ({ ...f, stamp: rand() % 4 === 0 ? 'stale' : f.stamp }));
    const kept = unchangedSelection(selected, files);
    const key = f => `${f.group}\0${f.path}`;
    const map = new Map(files.map(f => [key(f), f.stamp]));
    assert.deepEqual(
      kept,
      selected.filter(f => map.get(key(f)) === f.stamp)
    );
    for (const f of files) {
      const expected = kept.some(k => key(k) === key(f));
      assert.equal(isChangeSelected(kept, f), expected);
    }
  }
});
