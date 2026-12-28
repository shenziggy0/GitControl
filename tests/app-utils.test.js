import test from "node:test";
import assert from "node:assert/strict";
import { commitFileKind } from "../src/app/utils/git.js";
import { combineReport } from "../src/app/utils/report.js";

test("commitFileKind 根据 numstat 推导 A/M/D 与二进制", () => {
  assert.equal(commitFileKind({ plus: "12", minus: "0" }), "A");
  assert.equal(commitFileKind({ plus: "0", minus: "7" }), "D");
  assert.equal(commitFileKind({ plus: "3", minus: "2" }), "M");
  assert.equal(commitFileKind({ plus: "-", minus: "-" }), "M");
  assert.equal(commitFileKind({ kind: "D", plus: "1", minus: "0" }), "D");
});

test("combineReport 按作者过滤并按工作树/提交去重", () => {
  const raw = {
    rows: [
      {
        project: { id: "a", name: "A" },
        common: "/git/shared",
        entries: [
          { sha: "1111111", author: "甲", subject: "一", ts: 1 },
          { sha: "2222222", author: "乙", subject: "二", ts: 2 },
        ],
      },
      {
        project: { id: "b", name: "B" },
        common: "/git/shared",
        entries: [
          { sha: "1111111", author: "甲", subject: "一", ts: 1 },
          { sha: "3333333", author: "甲", subject: "三", ts: 3 },
        ],
      },
    ],
  };
  const all = combineReport(raw, { author: "all", dedupe: false });
  assert.equal(all.total, 4);
  assert.equal(all.allEntries.length, 4);
  const deduped = combineReport(raw, { author: "all", dedupe: true });
  assert.equal(deduped.total, 3);
  assert.deepEqual(
    deduped.rows.map((row) => row.count),
    [2, 1]
  );
  const byAuthor = combineReport(raw, { author: "乙", dedupe: true });
  assert.equal(byAuthor.total, 1);
  assert.equal(byAuthor.allEntries[0].projectName, "A");
});

test("combineReport 空数据安全返回", () => {
  assert.equal(combineReport(null), null);
  const empty = combineReport({ rows: [] }, {});
  assert.equal(empty.total, 0);
  assert.deepEqual(empty.allEntries, []);
});

test("项目置顶与分组排序", async () => {
  const { groupProjects, projectMeta, sortProjectsWithMeta } = await import(
    "../src/app/utils/projects.js"
  );
  const settings = {
    projectMeta: {
      a: { pinned: true, group: "工作" },
      b: { pinned: false, group: "工作" },
      c: { pinned: false, group: null },
    },
  };
  const projects = [
    { id: "c", name: "C" },
    { id: "b", name: "B" },
    { id: "a", name: "A" },
  ];
  assert.deepEqual(
    sortProjectsWithMeta(projects, settings).map((p) => p.id),
    ["a", "b", "c"]
  );
  assert.deepEqual(
    groupProjects(projects, settings).map((g) => [g.group, g.projects.map((p) => p.id)]),
    [
      ["置顶", ["a"]],
      ["工作", ["b"]],
      ["", ["c"]],
    ]
  );
  assert.deepEqual(projectMeta(settings, "missing"), {
    pinned: false,
    group: null,
  });
});

test("mapConcurrent 限制并发并按取消条件停止派发", async () => {
  const { mapConcurrent } = await import("../src/app/utils/async.js");
  let active = 0;
  let maxActive = 0;
  let started = 0;
  const progress = [];
  const results = await mapConcurrent(
    Array.from({ length: 10 }, (_, i) => i),
    3,
    async (item) => {
      active += 1;
      started += 1;
      maxActive = Math.max(maxActive, active);
      await new Promise((resolve) => setTimeout(resolve, 5));
      active -= 1;
      return item * 2;
    },
    (done, total) => progress.push([done, total])
  );
  assert.equal(maxActive, 3);
  assert.equal(started, 10);
  assert.deepEqual(results.map((r) => r.value), [0, 2, 4, 6, 8, 10, 12, 14, 16, 18]);
  assert.equal(progress.at(-1)[0], 10);

  let dispatched = 0;
  const cancelled = await mapConcurrent(
    Array.from({ length: 10 }, (_, i) => i),
    2,
    async (item) => {
      dispatched += 1;
      return item;
    },
    null,
    () => dispatched < 2
  );
  assert.equal(dispatched, 2);
  assert.equal(cancelled.filter(Boolean).length, 2);
});
