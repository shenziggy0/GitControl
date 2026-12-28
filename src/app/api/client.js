import { invoke, Channel } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { createPreviewState } from "./previewFixtures.js";

export const isTauri =
  typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

let previewStore = null;
function store() {
  if (!previewStore) previewStore = createPreviewState();
  return previewStore;
}

const clone = (v) => structuredClone(v);

async function runPreview(cmd, args = {}) {
  const s = store();
  switch (cmd) {
    case "prefers_solid_surfaces":
      return false;
    case "desktop_status":
    case "global_search":
      return null;
    case "project_list":
      return clone(s.settings);
    case "project_select":
      s.settings.selected = args.projectId;
      return true;
    case "project_watch":
      return true;
    case "project_open": {
      const id = `proj-${Date.now()}`;
      const p = {
        id,
        name: args.kind === "folder" ? "New Workspace" : "New Repository",
        path: `/Users/ziggy/Documents/projects/${id}`,
        gitExpected: args.kind !== "folder",
      };
      s.settings.projects.push(p);
      s.settings.selected = id;
      s.statuses[id] = {
        kind: args.kind === "folder" ? "folder" : "git",
        operation_in_progress: false,
        branch: args.kind === "folder" ? null : "main",
        head: args.kind === "folder" ? null : "0123456789abcdef0123456789abcdef01234567",
        files: [],
        local: [],
        tracking: [],
        tags: [],
        tags_error: null,
        remotes: [],
        upstream_urls: null,
      };
      return clone(p);
    }
    case "project_remove": {
      const index = s.settings.projects.findIndex((p) => p.id === args.projectId);
      if (index < 0) throw new Error("项目不存在。");
      const [removed] = s.settings.projects.splice(index, 1);
      s.removedProjects.push({ index, project: removed });
      if (s.settings.selected === args.projectId) {
        s.settings.selected = s.settings.projects[0]?.id ?? null;
      }
      return clone(s.settings);
    }
    case "project_update_meta": {
      if (!s.settings.projects.some((p) => p.id === args.projectId)) {
        throw new Error("项目已移除。");
      }
      if (!s.settings.projectMeta) s.settings.projectMeta = {};
      const meta = (s.settings.projectMeta[args.projectId] ||= {
        pinned: false,
        group: null,
      });
      if (args.pinned !== undefined && args.pinned !== null) {
        meta.pinned = Boolean(args.pinned);
      }
      if (typeof args.group === "string") {
        const trimmed = args.group.trim();
        if (trimmed.length > 40) throw new Error("分组名称过长（最多 40 个字符）。");
        if (trimmed === "置顶") {
          throw new Error("“置顶”是保留分区名称，请换一个分组名。");
        }
        meta.group = trimmed || null;
      }
      return clone(s.settings);
    }
    case "project_rename_group": {
      const from = String(args.from || "").trim();
      const to = String(args.to || "").trim();
      if (!from) throw new Error("请选择要重命名的分组。");
      if (!to) throw new Error("新的分组名称不能为空。");
      if (to.length > 40) throw new Error("分组名称过长（最多 40 个字符）。");
      if (to === "置顶") throw new Error("“置顶”是保留分区名称，请换一个分组名。");
      if (!s.settings.projectMeta) s.settings.projectMeta = {};
      const members = s.settings.projects.filter(
        (p) => s.settings.projectMeta[p.id]?.group === from
      );
      if (members.length === 0) throw new Error("该分组下没有项目。");
      for (const project of members) {
        s.settings.projectMeta[project.id].group = to;
      }
      return clone(s.settings);
    }
    case "project_restore": {
      const index = s.removedProjects.findIndex(
        (r) => r.project.id === args.projectId
      );
      if (index < 0) throw new Error("该列表项已恢复或无法撤销。");
      const [removed] = s.removedProjects.splice(index, 1);
      s.settings.projects.splice(
        Math.min(removed.index, s.settings.projects.length),
        0,
        removed.project
      );
      if (!s.settings.selected) s.settings.selected = removed.project.id;
      return clone(s.settings);
    }
    case "repo_compare":
      return (args.pairs || []).map(([a, b]) => {
        if (a === b) return [0, 0];
        if (a.startsWith("33ab")) return [0, 2];
        return [1, 0];
      });
    case "remote_refresh": {
      await new Promise((r) => setTimeout(r, 450));
      const st = s.statuses[args.projectId];
      const refs = (st?.tracking || []).map((t) => ({
        name: t.name,
        oid: t.oid,
        available: true,
      }));
      return {
        name: args.name,
        timestamp: Math.floor(Date.now() / 1000),
        refs,
        error: null,
        history_error: null,
      };
    }
    case "project_scan_children":
      return {
        scanId: "scan-demo-1",
        repositories: [
          { relativePath: "apps/mobile-kit", projectId: null },
          { relativePath: "services/sync-worker", projectId: null },
        ],
        unreadableCount: 0,
      };
    case "project_child_summary":
      return {
        kind: "git",
        head: "8f3a12bc99887766554433221100aabbccddeeff",
        branch: args.relativePath.includes("mobile") ? "feat/ios26" : "main",
        files: args.relativePath.includes("mobile") ? 3 : 0,
        ahead: args.relativePath.includes("mobile") ? 2 : 0,
        timestamp: Math.floor(Date.now() / 1000) - 900,
        source: "verified",
      };
    case "project_open_child": {
      const id = `child-${args.relativePath.replaceAll("/", "-")}`;
      const existing = s.settings.projects.find((p) => p.id === id);
      if (existing) return clone(existing);
      const p = {
        id,
        name: args.relativePath.split("/").pop(),
        path: `/Users/ziggy/Documents/projects/Studio/${args.relativePath}`,
        gitExpected: true,
      };
      s.settings.projects.push(p);
      s.statuses[id] = {
        kind: "git",
        operation_in_progress: false,
        branch: "main",
        head: "8f3a12bc99887766554433221100aabbccddeeff",
        files: [],
        local: [],
        tracking: [],
        tags: [],
        tags_error: null,
        remotes: ["origin"],
        upstream_urls: null,
      };
      return clone(p);
    }
    case "discover_projects":
      return {
        token: "disc-1",
        root: "/Users/ziggy/Documents/projects",
        items: [
          { relative: "DesignTokens", kind: "Git 仓库", registered: false, selectable: true },
          { relative: "LocalNotes", kind: "Git 仓库", registered: false, selectable: true },
          { relative: "GitControl", kind: "Git 仓库", registered: true, selectable: false },
          { relative: "Archive", kind: "工程标记 · 未发现 Git", registered: false, selectable: false },
        ],
        unreadable: 0,
        skipped: 3,
        limited: false,
      };
    case "register_projects":
      return (args.indices || []).map((idx) => {
        const name = idx === 0 ? "DesignTokens" : "LocalNotes";
        const id = `disc-${name.toLowerCase()}`;
        const p = { id, name, path: `/Users/ziggy/Documents/projects/${name}`, gitExpected: true };
        if (!s.settings.projects.some((x) => x.id === id)) {
          s.settings.projects.push(p);
          s.statuses[id] = {
            kind: "git",
            operation_in_progress: false,
            branch: "main",
            head: "aaaa1111bbbb2222cccc3333dddd4444eeee5555",
            files: [],
            local: [],
            tracking: [],
            tags: [],
            tags_error: null,
            remotes: [],
            upstream_urls: null,
          };
        }
        return p;
      });
    case "repo_status":
      return clone(s.statuses[args.projectId] ?? s.statuses["proj-gitcontrol"]);
    case "repo_patch": {
      const sample = s.diffSamples[args.path];
      if (sample) return clone(sample);
      return {
        kind: "patch",
        truncated: false,
        oldPath: args.path,
        newPath: args.path,
        raw: `@@ -1,3 +1,5 @@\n // ${args.path}\n+export const ready = true;\n+export const updatedAt = "2026-12-28";`,
        lines: [
          { old: 1, new: 1, text: `// ${args.path}`, kind: "context" },
          { old: null, new: 2, text: "export const ready = true;", kind: "add" },
          { old: null, new: 3, text: 'export const updatedAt = "2026-12-28";', kind: "add" },
        ],
      };
    }
    case "repo_line_origin":
      return {
        commit: clone(s.commits[0]),
        path: args.selection.path,
        line: args.selection.number,
      };
    case "repo_commit_selected": {
      const st = s.statuses[args.projectId];
      const keys = new Set((args.selected || []).map((c) => `${c.group}:${c.path}`));
      if (st) st.files = st.files.filter((c) => !keys.has(`${c.group}:${c.path}`));
      const oid = `c0ffee${Date.now().toString(16)}000000000000000000000000`.slice(0, 40);
      s.commits.unshift({
        sha: oid,
        date: new Date().toISOString().slice(0, 10),
        subject: args.message,
        author: "Ziggy",
        parents: st?.head || "",
      });
      if (st) st.head = oid;
      s.lastCommitOid = oid;
      return oid;
    }
    case "repo_commit_outcome":
      return s.lastCommitOid;
    case "repo_commit_summary":
      return clone(s.commits.find((c) => c.sha === args.oid) ?? s.commits[0]);
    case "repo_history":
      return clone(s.commits);
    case "repo_history_page": {
      const skip = Math.max(0, args.skip || 0);
      const limit = Math.min(500, Math.max(1, args.limit || 200));
      const page = s.commits.slice(skip, skip + limit);
      return {
        commits: clone(page),
        hasMore: s.commits.length > skip + page.length,
      };
    }
    case "repo_detail":
      // 与后端 commit_files 一致：numstat 只返回 path / plus / minus，没有 kind
      return [
        { path: "src/app/App.jsx", plus: "212", minus: "0" },
        { path: "src/app/styles/tokens.css", plus: "48", minus: "19" },
        { path: "src/app/components/DiffViewer.jsx", plus: "34", minus: "8" },
      ];
    case "compare_revisions":
      if (args.file) {
        return {
          raw: `@@ -1,4 +1,6 @@\n // 对比 ${args.base.slice(0, 7)}..${args.tip.slice(0, 7)}\n-const legacy = true;\n+const liquidGlass = true;\n+const engine = "glisse";`,
          truncated: false,
        };
      }
      return {
        files: [
          { path: "src/app/styles/tokens.css", kind: "M", plus: "48", minus: "19" },
          { path: "src/app/App.jsx", kind: "A", plus: "212", minus: "0" },
          { path: "src/app/components/DiffViewer.jsx", kind: "M", plus: "34", minus: "8" },
        ],
        subjects: s.commits.slice(0, 3).map((c) => `${c.sha.slice(0, 7)} ${c.subject}`),
        more: false,
      };
    case "file_history":
      return s.commits.slice(0, 4).map((c) => ({
        sha: c.sha,
        date: c.date,
        author: c.author,
        subject: c.subject,
        path: args.path,
        kind: "M",
      }));
    case "revision_file":
      return {
        before: "// 当前工作区内容\nexport const glass = true;\n",
        after: `// 版本 ${args.oid.slice(0, 7)} 内容\nexport const glass = false;\n`,
        version: "ver-demo-1",
        kind: "modified",
      };
    case "repo_sync_preview": {
      const token = `sync-${Date.now()}`;
      const preview = {
        branch: s.statuses[args.projectId]?.branch || "main",
        localOid: s.commits[0].sha,
        remote: "origin",
        remoteRef: "refs/heads/feat/liquid-glass-ui",
        remoteOid: s.commits[1].sha,
        target: "github.com/shenziggy0/GitControl",
        targetId: "origin-push",
        commits: clone(s.commits.slice(0, 2)),
        canPush: true,
        total: 2,
        timestamp: Math.floor(Date.now() / 1000),
      };
      if (args.pushing) s.pushTokens.set(token, preview);
      return { token, preview };
    }
    case "repo_push":
      s.pushTokens.delete(args.token);
      return "已推送 2 个提交到 origin/feat/liquid-glass-ui。";
    case "repo_operations":
      return {
        repo: clone(s.statuses[args.projectId] ?? s.statuses["proj-gitcontrol"]),
        trees: clone(s.trees),
        stashes: clone(s.stashes),
        points: clone(s.points),
        log: clone(s.reflog),
        blocked: s.statuses[args.projectId]?.files.some((f) => f.group === "conflict")
          ? "存在未解决的冲突。请在终端使用 git status 查看冲突文件后再继续。"
          : "",
      };
    case "operation_preview": {
      const token = `op-${Date.now()}`;
      const preview = {
        token,
        title: `预览操作：${args.request.kind}${args.request.name ? ` · ${args.request.name}` : ""}`,
        detail: `目标：${args.request.target || "当前分支"}\n所有写入操作均经一次性确认令牌执行，防止状态竞态。`,
        recovery: "执行前保存本地恢复点，可在「恢复」列表中随时找回。",
      };
      s.pendingTickets.set(token, args.request);
      return preview;
    }
    case "operation_apply": {
      const req = s.pendingTickets.get(args.token);
      s.pendingTickets.delete(args.token);
      // 浏览器预览里让切换分支真实反映到状态，便于验证刷新链路
      if (req?.kind === "switch") {
        const st = s.statuses[args.projectId];
        const target = (st?.local || []).find((b) => b.name === req.target);
        if (st && target) {
          st.branch = target.name;
          st.head = target.oid;
        }
      }
      return `已完成 · ${req?.kind || "操作"}`;
    }
    case "snapshot_list":
      return { items: clone(s.snapshots), bytes: s.snapshotBytes, limit: 512 * 1024 * 1024 };
    case "snapshot_create": {
      const snap = {
        id: `snap-${Date.now()}`,
        name: args.name || "手动快照",
        timestamp: Math.floor(Date.now() / 1000),
        head: s.commits[0].sha,
        undo: false,
        entries: {},
      };
      s.snapshots.unshift(snap);
      return clone(snap);
    }
    case "snapshot_delete":
      s.snapshots = s.snapshots.filter((x) => x.id !== args.snapshotId);
      return null;
    case "snapshot_preview":
      if (args.path) {
        return {
          before: "export const mode = 'current';\n",
          after: "export const mode = 'snapshot';\n",
          version: "snap-ver-1",
          kind: "modified",
        };
      }
      return [
        { path: "src/app/styles/tokens.css", version: "snap-ver-1", kind: "modify" },
        { path: "src/app/App.jsx", version: "snap-ver-2", kind: "add" },
      ];
    case "snapshot_restore_file":
      return clone(s.snapshots[0]);
    case "project_insights": {
      const st = s.statuses[args.projectId] ?? s.statuses["proj-gitcontrol"];
      const branch = st.local.find((b) => b.name === st.branch);
      return {
        status: {
          kind: st.kind,
          head: st.head,
          branch: st.branch,
          files: new Set(st.files.map((f) => f.path)).size,
          ahead: branch ? 1 : 0,
          timestamp: Math.floor(Date.now() / 1000) - 420,
          source: st.remotes.length ? "verified" : "local",
        },
        stack: ["Tauri", "Rust", "Node.js", "React"],
        last: Math.floor(Date.now() / 1000) - 7200,
        subject: s.commits[0].subject,
      };
    }
    case "activity_log":
      if (s.failActivityOnce && s.failActivityOnce === args.projectId) {
        s.failActivityOnce = null;
        throw new Error("预览注入的读取失败");
      }
      return {
        entries: clone(s.activityEntries),
        more: false,
        common: "/Users/ziggy/Documents/projects/GitControl/.git",
      };
    case "github_items":
      return {
        slug: "shenziggy0/GitControl",
        items: clone(s.githubData[args.category] || []),
      };
    case "github_open":
      window.open(args.url, "_blank", "noopener,noreferrer");
      return null;
    case "export_markdown":
      return true;
    case "project_launch":
      return null;
    case "workspace_search": {
      const q = (args.query || "").toLowerCase();
      const hits = [];
      for (const b of s.statuses["proj-gitcontrol"].local) {
        if (!q || b.name.toLowerCase().includes(q)) {
          hits.push({ branch: clone(b), cloud: false, commit: null });
        }
      }
      for (const c of s.commits) {
        if (!q || c.subject.toLowerCase().includes(q) || c.sha.includes(q)) {
          hits.push({ branch: null, cloud: false, commit: clone(c) });
        }
      }
      return {
        repository: args.repository,
        label: "GitControl",
        path: "/Users/ziggy/Documents/projects/GitControl",
        hits,
      };
    }
    case "agent_list":
      return clone(s.agents);
    case "agent_select":
      s.agents.selected = args.kind;
      s.settings.agentKind = args.kind;
      return null;
    case "agent_prepare": {
      const preview = {
        id: `prev-${Date.now()}`,
        agent: s.agents.selected,
        incomplete: false,
        text: `${args.material.question}\n\n本机 Git 读出的资料：{"branch":"feat/liquid-glass-ui","files":5}\n用户选中的文件：${JSON.stringify(args.material.selected || [])}`,
      };
      s.previews.set(preview.id, preview);
      return preview;
    }
    case "agent_discard_preview":
      s.previews.delete(args.previewId);
      return null;
    case "agent_send": {
      const onEvent = args.events;
      setTimeout(() => {
        onEvent?.({ kind: "started", agent: "Claude Code" });
      }, 100);
      const chunks = [
        "### 当前工作区摘要\n\n",
        "- 分支：`feat/liquid-glass-ui`\n",
        "- 已暂存 **2** 个文件，未暂存 **2** 个文件，未跟踪 **1** 个文件。\n",
        "- 建议将 `tokens.css` 与 `App.jsx` 拆分成一次基础架构提交，再单独提交 DiffViewer 与视图改动。\n",
      ];
      for (let i = 0; i < chunks.length; i++) {
        await new Promise((r) => setTimeout(r, 120));
        onEvent?.({ kind: "delta", text: chunks[i] });
      }
      return null;
    }
    case "agent_cancel":
      return null;
    case "terminal_open":
    case "agent_login_open":
    case "agent_terminal_open": {
      const id = `term-${Date.now()}`;
      setTimeout(() => {
        args.events?.({
          kind: "data",
          data: "\r\nGitControl 预览模式终端（真实桌面运行将接入本机 PTY shell）。\r\n$ git status -sb\r\n## feat/liquid-glass-ui...origin/feat/liquid-glass-ui [ahead 1]\r\nA  src/app/App.jsx\r\nM  src/app/styles/tokens.css\r\nM  src/app/components/DiffViewer.jsx\r\n$ ",
        });
      }, 60);
      return id;
    }
    case "terminal_write":
      if (args.data === "\r" || args.data === "\n") {
        // Echo handled in UI in preview mode
      }
      return null;
    case "terminal_resize":
    case "terminal_close":
      return null;
    default:
      throw new Error(`未实现的预览命令：${cmd}`);
  }
}

export async function call(cmd, args = {}) {
  if (!isTauri) {
    return runPreview(cmd, args);
  }
  return invoke(cmd, args);
}

export async function callWithChannel(cmd, args, onEvent) {
  if (!isTauri) {
    return runPreview(cmd, { ...args, events: onEvent });
  }
  const channel = new Channel();
  channel.onmessage = onEvent;
  return invoke(cmd, { ...args, events: channel });
}

export async function onAppEvent(eventName, handler) {
  if (!isTauri) return () => {};
  return listen(eventName, handler);
}
