const nowSec = Math.floor(Date.now() / 1000);

function stressHistoryCount() {
  if (typeof window === "undefined") return 0;
  const value = Number(
    new URLSearchParams(window.location.search).get("stressHistory")
  );
  return Number.isFinite(value) && value > 0 && value <= 20000
    ? Math.floor(value)
    : 0;
}

function stressOid(index) {
  return (index + 1).toString(16).padStart(40, "0");
}

function applyStressHistory(state, count) {
  const commits = [];
  for (let index = 0; index < count; index += 1) {
    commits.push({
      sha: stressOid(index),
      parents: index === 0 ? "" : stressOid(index - 1),
      author: "Perf Tester",
      date: `2026-12-${String((index % 28) + 1).padStart(2, "0")}`,
      subject: `perf: 压力测试提交 ${index + 1}`,
    });
  }
  state.commits = commits;
  const status = state.statuses["proj-gitcontrol"];
  const head = stressOid(count - 1);
  status.head = head;
  status.branch = "feat/liquid-glass-ui";
  const headBranch = status.local.find(
    (branch) => branch.name === "feat/liquid-glass-ui"
  );
  if (headBranch) headBranch.oid = head;
  const existing = new Set(status.local.map((branch) => branch.name));
  for (let branchIndex = 1; branchIndex <= 30; branchIndex += 1) {
    const name = `perf/branch-${branchIndex}`;
    if (existing.has(name)) continue;
    status.local.push({
      name,
      oid: stressOid(Math.max(0, count - 1 - branchIndex * 23)),
      remote: "origin",
      upstream: `origin/${name}`,
      merge: `refs/heads/${name}`,
    });
  }
}


function daysAgo(days, hourOffset = 0) {
  return nowSec - days * 86400 - hourOffset * 3600;
}

function isoDate(ts) {
  return new Date(ts * 1000).toISOString().slice(0, 10);
}

export function createPreviewState() {
  const projects = [
    {
      id: "proj-gitcontrol",
      name: "GitControl",
      path: "/Users/ziggy/Documents/projects/GitControl",
      gitExpected: true,
    },
    {
      id: "proj-meadow",
      name: "Meadow Widgets",
      path: "/Users/ziggy/Documents/projects/Meadow",
      gitExpected: true,
    },
    {
      id: "proj-studio",
      name: "Studio Workspace",
      path: "/Users/ziggy/Documents/projects/Studio",
      gitExpected: false,
    },
    {
      id: "proj-api",
      name: "SyncCore API",
      path: "/Users/ziggy/Documents/projects/SyncCore",
      gitExpected: true,
    },
  ];

  const statuses = {
    "proj-gitcontrol": {
      kind: "git",
      operation_in_progress: false,
      branch: "feat/liquid-glass-ui",
      head: "24d8fb9e1a3c8d45f20b7c6a91e83d40b5a1c209",
      files: [
        {
          path: "src/app/App.jsx",
          old: null,
          group: "staged",
          code: "A",
          stamp: "staged-1",
        },
        {
          path: "src/app/styles/tokens.css",
          old: null,
          group: "staged",
          code: "M",
          stamp: "staged-2",
        },
        {
          path: "src/app/components/DiffViewer.jsx",
          old: null,
          group: "unstaged",
          code: "M",
          stamp: "unstaged-1",
        },
        {
          path: "src/app/views/ChangesView.jsx",
          old: null,
          group: "unstaged",
          code: "M",
          stamp: "unstaged-2",
        },
        {
          path: "src/app/views/OperationsView.jsx",
          old: null,
          group: "untracked",
          code: "?",
          stamp: "untracked-1",
        },
      ],
      local: [
        {
          name: "feat/liquid-glass-ui",
          oid: "24d8fb9e1a3c8d45f20b7c6a91e83d40b5a1c209",
          remote: "origin",
          upstream: "origin/feat/liquid-glass-ui",
          merge: "refs/heads/feat/liquid-glass-ui",
        },
        {
          name: "master",
          oid: "94fad32f48e2c7a13b60d9e0f1a2b3c4d5e6f708",
          remote: "origin",
          upstream: "origin/master",
          merge: "refs/heads/master",
        },
        {
          name: "release/1.1",
          oid: "95ee3f8d7c6b5a4e3d2c1b0a9f8e7d6c5b4a3210",
          remote: "origin",
          upstream: "origin/release/1.1",
          merge: "refs/heads/release/1.1",
        },
      ],
      tracking: [
        {
          name: "origin/master",
          oid: "94fad32f48e2c7a13b60d9e0f1a2b3c4d5e6f708",
          remote: "origin",
          upstream: "",
          merge: "",
        },
        {
          name: "origin/feat/liquid-glass-ui",
          oid: "94fad32f48e2c7a13b60d9e0f1a2b3c4d5e6f708",
          remote: "origin",
          upstream: "",
          merge: "",
        },
      ],
      tags: [
        {
          name: "v1.1.0",
          oid: "95ee3f8d7c6b5a4e3d2c1b0a9f8e7d6c5b4a3210",
          unavailable: false,
        },
        {
          name: "v1.0.1",
          oid: "b99ed0b12a34c56d78e90f12a34b56c78d90ef12",
          unavailable: false,
        },
      ],
      tags_error: null,
      remotes: ["origin"],
      upstream_urls: {
        fetch_id: "origin-fetch",
        push_id: "origin-push",
      },
    },
    "proj-meadow": {
      kind: "git",
      operation_in_progress: false,
      branch: "main",
      head: "7c12af0e8d94b211a345c678d90e1f23a45b6789",
      files: [
        {
          path: "widgets/CalendarCard.swift",
          old: null,
          group: "unstaged",
          code: "M",
          stamp: "m-1",
        },
        {
          path: "widgets/ClockWidget.swift",
          old: null,
          group: "conflict",
          code: "U",
          stamp: "m-2",
        },
      ],
      local: [
        {
          name: "main",
          oid: "7c12af0e8d94b211a345c678d90e1f23a45b6789",
          remote: "origin",
          upstream: "origin/main",
          merge: "refs/heads/main",
        },
      ],
      tracking: [
        {
          name: "origin/main",
          oid: "7c12af0e8d94b211a345c678d90e1f23a45b6789",
          remote: "origin",
          upstream: "",
          merge: "",
        },
      ],
      tags: [],
      tags_error: null,
      remotes: ["origin"],
      upstream_urls: null,
    },
    "proj-studio": {
      kind: "folder",
      operation_in_progress: false,
      branch: null,
      head: null,
      files: [],
      local: [],
      tracking: [],
      tags: [],
      tags_error: null,
      remotes: [],
      upstream_urls: null,
    },
    "proj-api": {
      kind: "git",
      operation_in_progress: false,
      branch: "main",
      head: "33ab89f1c2d3e4f5a6b7c8d9e0f1a2b3c4d5e6f7",
      files: [],
      local: [
        {
          name: "main",
          oid: "33ab89f1c2d3e4f5a6b7c8d9e0f1a2b3c4d5e6f7",
          remote: "origin",
          upstream: "origin/main",
          merge: "refs/heads/main",
        },
      ],
      tracking: [
        {
          name: "origin/main",
          oid: "44cd89f1c2d3e4f5a6b7c8d9e0f1a2b3c4d5e6f7",
          remote: "origin",
          upstream: "",
          merge: "",
        },
      ],
      tags: [],
      tags_error: null,
      remotes: ["origin"],
      upstream_urls: null,
    },
  };

  const commits = [
    {
      sha: "24d8fb9e1a3c8d45f20b7c6a91e83d40b5a1c209",
      date: isoDate(daysAgo(0, 2)),
      subject: "接入液态玻璃 Chrome 分层与语义配色 Token",
      author: "Ziggy",
      parents: "94fad32f48e2c7a13b60d9e0f1a2b3c4d5e6f708",
    },
    {
      sha: "94fad32f48e2c7a13b60d9e0f1a2b3c4d5e6f708",
      date: isoDate(daysAgo(1, 5)),
      subject: "Merge branch 'feat/terminal-colors' into master",
      author: "Ziggy",
      parents: "95ee3f8d7c6b5a4e3d2c1b0a9f8e7d6c5b4a3210 fb84181920a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5",
    },
    {
      sha: "fb84181920a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5",
      date: isoDate(daysAgo(2, 3)),
      subject: "feat: 补全终端配色与路径搜索测试",
      author: "Ziggy",
      parents: "aa868173c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9",
    },
    {
      sha: "95ee3f8d7c6b5a4e3d2c1b0a9f8e7d6c5b4a3210",
      date: isoDate(daysAgo(3, 1)),
      subject: "ci: 将 Rust 测试切换至 macOS Intel 运行器",
      author: "Ziggy",
      parents: "aa868173c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9",
    },
    {
      sha: "aa868173c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9",
      date: isoDate(daysAgo(7, 4)),
      subject: "feat: 完善多仓管理、登记校验和 AI 资料确认",
      author: "Ziggy",
      parents: "b99ed0b12a34c56d78e90f12a34b56c78d90ef12",
    },
    {
      sha: "b99ed0b12a34c56d78e90f12a34b56c78d90ef12",
      date: isoDate(daysAgo(11, 2)),
      subject: "release: 发布 v1.0.1",
      author: "Ziggy",
      parents: "",
    },
  ];

  const diffSamples = {
    "src/app/styles/tokens.css": {
      kind: "patch",
      truncated: false,
      oldPath: "src/app/styles/tokens.css",
      newPath: "src/app/styles/tokens.css",
      raw: `@@ -14,8 +14,10 @@\n :root {\n-  --surface-card: rgba(255, 255, 255, 0.78);\n-  --blur-card: blur(20px);\n+  --apple-grouped-bg: #f2f2f7;\n+  --apple-grouped-bg-secondary: #ffffff;\n+  --lg-fill: #007aff;\n+  --lg-corner-shape: squircle;\n   --apple-label: #000000;\n }`,
      lines: [
        { old: 14, new: 14, text: ":root {", kind: "context" },
        { old: 15, new: null, text: "  --surface-card: rgba(255, 255, 255, 0.78);", kind: "remove" },
        { old: 16, new: null, text: "  --blur-card: blur(20px);", kind: "remove" },
        { old: null, new: 15, text: "  --apple-grouped-bg: #f2f2f7;", kind: "add" },
        { old: null, new: 16, text: "  --apple-grouped-bg-secondary: #ffffff;", kind: "add" },
        { old: null, new: 17, text: "  --lg-fill: #007aff;", kind: "add" },
        { old: null, new: 18, text: "  --lg-corner-shape: squircle;", kind: "add" },
        { old: 17, new: 19, text: "  --apple-label: #000000;", kind: "context" },
        { old: 18, new: 20, text: "}", kind: "context" },
      ],
    },
    "src/app/components/DiffViewer.jsx": {
      kind: "patch",
      truncated: false,
      oldPath: "src/app/components/DiffViewer.jsx",
      newPath: "src/app/components/DiffViewer.jsx",
      raw: `@@ -32,7 +32,11 @@\n export function DiffViewer({ diff, onInspectLine }) {\n   const [mode, setMode] = useState("unified");\n-  const fontSize = 12;\n+  const [fontSize, setFontSize] = useState(12.5);\n+  return (\n+    <section className="gc-card gc-diff-surface">\n+      <DiffToolbar mode={mode} onModeChange={setMode} fontSize={fontSize} />\n+    </section>\n+  );\n }`,
      lines: [
        { old: 32, new: 32, text: "export function DiffViewer({ diff, onInspectLine }) {", kind: "context" },
        { old: 33, new: 33, text: "  const [mode, setMode] = useState(\"unified\");", kind: "context" },
        { old: 34, new: null, text: "  const fontSize = 12;", kind: "remove" },
        { old: null, new: 34, text: "  const [fontSize, setFontSize] = useState(12.5);", kind: "add" },
        { old: null, new: 35, text: "  return (", kind: "add" },
        { old: null, new: 36, text: "    <section className=\"gc-card gc-diff-surface\">", kind: "add" },
        { old: null, new: 37, text: "      <DiffToolbar mode={mode} onModeChange={setMode} fontSize={fontSize} />", kind: "add" },
        { old: null, new: 38, text: "    </section>", kind: "add" },
        { old: null, new: 39, text: "  );", kind: "add" },
        { old: 35, new: 40, text: "}", kind: "context" },
      ],
    },
    "src/app/App.jsx": {
      kind: "new",
      truncated: false,
      oldPath: "src/app/App.jsx",
      newPath: "src/app/App.jsx",
      raw: `import { SidebarProvider, Sidebar, Toolbar, TabBar, ScrollArea } from "glisse";\n\nexport function App() {\n  return (\n    <div className="gc-ambient-canvas">\n      <div className="gc-ambient-layer" data-glisse-backdrop="" />\n      <SidebarProvider defaultOpen>\n        {/* Chrome 使用液态玻璃，主内容保持干净实底 */}\n      </SidebarProvider>\n    </div>\n  );\n}`,
      lines: [
        { old: null, new: 1, text: "import { SidebarProvider, Sidebar, Toolbar, TabBar, ScrollArea } from \"glisse\";", kind: "add" },
        { old: null, new: 2, text: "", kind: "add" },
        { old: null, new: 3, text: "export function App() {", kind: "add" },
        { old: null, new: 4, text: "  return (", kind: "add" },
        { old: null, new: 5, text: "    <div className=\"gc-ambient-canvas\">", kind: "add" },
        { old: null, new: 6, text: "      <div className=\"gc-ambient-layer\" data-glisse-backdrop=\"\" />", kind: "add" },
        { old: null, new: 7, text: "      <SidebarProvider defaultOpen>", kind: "add" },
        { old: null, new: 8, text: "        {/* Chrome 使用液态玻璃，主内容保持干净实底 */}", kind: "add" },
        { old: null, new: 9, text: "      </SidebarProvider>", kind: "add" },
        { old: null, new: 10, text: "    </div>", kind: "add" },
        { old: null, new: 11, text: "  );", kind: "add" },
        { old: null, new: 12, text: "}", kind: "add" },
      ],
    },
  };

  const snapshots = [
    {
      id: "snap-1",
      name: "液态玻璃重构前快照",
      timestamp: daysAgo(0, 6),
      head: "94fad32f48e2c7a13b60d9e0f1a2b3c4d5e6f708",
      undo: false,
      entries: {},
    },
    {
      id: "snap-2",
      name: "自动恢复点 · 合并前",
      timestamp: daysAgo(2, 4),
      head: "95ee3f8d7c6b5a4e3d2c1b0a9f8e7d6c5b4a3210",
      undo: true,
      entries: {},
    },
  ];

  const activityEntries = [
    { sha: "24d8fb9e", ts: daysAgo(0, 2), author: "Ziggy", subject: "接入液态玻璃 Chrome 分层" },
    { sha: "94fad32f", ts: daysAgo(0, 5), author: "Ziggy", subject: "清理过期设计文档并补全测试" },
    { sha: "1c8a92b0", ts: daysAgo(1, 3), author: "Ziggy", subject: "优化侧栏多仓切换状态计数" },
    { sha: "55df129a", ts: daysAgo(1, 8), author: "Ziggy", subject: "补全结构化 Diff 行溯源接口" },
    { sha: "95ee3f8d", ts: daysAgo(2, 4), author: "Ziggy", subject: "切换 Rust CI 到 Intel 运行器" },
    { sha: "7aa01e4f", ts: daysAgo(4, 2), author: "Ziggy", subject: "修复未跟踪文件路径显示" },
    { sha: "fb841819", ts: daysAgo(5, 3), author: "Ziggy", subject: "release: 发布 v1.1.0" },
    { sha: "aa868173", ts: daysAgo(7, 4), author: "Ziggy", subject: "完善多仓登记校验与 AI 资料确认" },
    { sha: "81bc22f0", ts: daysAgo(9, 1), author: "Ziggy", subject: "增加快照冲突提示" },
    { sha: "b99ed0b1", ts: daysAgo(11, 2), author: "Ziggy", subject: "release: 发布 v1.0.1" },
  ];

  const githubData = {
    prs: [
      { title: "feat: 全新 React + Glisse 液态玻璃界面", url: "https://github.com/shenziggy0/GitControl/pull/4", meta: "shenziggy0 · #4" },
      { title: "fix: 大仓库状态监听降级后自动重试", url: "https://github.com/shenziggy0/GitControl/pull/3", meta: "shenziggy0 · #3" },
    ],
    issues: [
      { title: "移动端窄屏 390px 下 Diff 缩放滑块易误触", url: "https://github.com/shenziggy0/GitControl/issues/12", meta: "ziggy · #12" },
      { title: "多工作树切换时刷新顶部 ahead/behind 计数", url: "https://github.com/shenziggy0/GitControl/issues/9", meta: "ziggy · #9" },
    ],
    runs: [
      { title: "ci: Rust & Frontend checks", url: "https://github.com/shenziggy0/GitControl/actions/runs/101", meta: "CI · success" },
      { title: "release: macOS dmg build", url: "https://github.com/shenziggy0/GitControl/actions/runs/98", meta: "Release · success" },
    ],
    releases: [
      { title: "GitControl v1.1.0", url: "https://github.com/shenziggy0/GitControl/releases/tag/v1.1.0", meta: "v1.1.0" },
      { title: "GitControl v1.0.1", url: "https://github.com/shenziggy0/GitControl/releases/tag/v1.0.1", meta: "v1.0.1" },
    ],
  };

  const state = {
    settings: {
      schemaVersion: 1,
      projects,
      selected: "proj-gitcontrol",
      agentKind: "claude",
      projectMeta: {},
    },
    statuses,
    commits,
    diffSamples,
    snapshots,
    snapshotBytes: 14820400,
    activityEntries,
    githubData,
    agents: {
      options: [
        { kind: "claude", label: "Claude Code", questions: true },
        { kind: "codex", label: "Codex CLI", questions: true },
        { kind: "antigravity", label: "Antigravity CLI", questions: true },
        { kind: "deepseek", label: "DeepSeek TUI", questions: false },
      ],
      selected: "claude",
    },
    stashes: [
      { key: "stash@{0}", oid: "5c12a0f9876543210fedcba9876543210fedcba9", label: "WIP on feat/liquid-glass-ui: 调整移动端 TabBar 间距" },
    ],
    trees: [
      { path: "/Users/ziggy/Documents/projects/GitControl", oid: "24d8fb9e1a3c8d45f20b7c6a91e83d40b5a1c209", branch: "feat/liquid-glass-ui", removable: false },
      { path: "/Users/ziggy/Documents/projects/GitControl-review", oid: "94fad32f48e2c7a13b60d9e0f1a2b3c4d5e6f708", branch: "master", removable: true },
    ],
    points: [
      { key: "refs/gitcontrol/restore/1766892000-aaaa/head", oid: "94fad32f48e2c7a13b60d9e0f1a2b3c4d5e6f708", label: "切换分支前保存当前提交" },
      { key: "refs/gitcontrol/restore/1766891000-bbbb/tag", oid: "95ee3f8d7c6b5a4e3d2c1b0a9f8e7d6c5b4a3210", label: "删除标签前保存的标签对象" },
      { key: "refs/gitcontrol/restore/1766890000-cccc/stash", oid: "5c12a0f9876543210fedcba9876543210fedcba9", label: "删除 stash 前保存的内容" },
    ],
    reflog: [
      { key: "HEAD@{0}", oid: "24d8fb9e1a3c8d45f20b7c6a91e83d40b5a1c209", label: "checkout: moving from master to feat/liquid-glass-ui" },
      { key: "HEAD@{1}", oid: "94fad32f48e2c7a13b60d9e0f1a2b3c4d5e6f708", label: "commit: 清理过期设计文档并补全终端配色与路径搜索测试" },
    ],
    pendingTickets: new Map(),
    pushTokens: new Map(),
    previews: new Map(),
    removedProjects: [],
    lastCommitOid: null,
    failActivityOnce:
      typeof window !== "undefined"
        ? new URLSearchParams(window.location.search).get("failActivityOnce")
        : null,
  };
  const stressCount = stressHistoryCount();
  if (stressCount > 0) applyStressHistory(state, stressCount);
  return state;
}
