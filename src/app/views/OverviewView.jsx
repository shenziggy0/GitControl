import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button, SearchField, SegmentedControl, Select, Spinner } from "glisse";
import {
  ArrowDown,
  ArrowUp,
  CloudCheck,
  FileText,
  Folder,
  FolderGit2,
  RefreshCw,
  Star,
} from "lucide-react";
import { call, callWithChannel } from "../api/client.js";
import { relativeTime } from "../utils/format.js";
import { projectMeta } from "../utils/projects.js";
import { ReportModal } from "../components/ReportModal.jsx";

function currentBranch(status) {
  if (!status || status.kind !== "git") return null;
  return (status.local || []).find((b) => b.name === status.branch) || null;
}

async function localDivergence(projectId, status) {
  const branch = currentBranch(status);
  if (!branch || !branch.upstream) return null;
  const tracking = (status.tracking || []).find((t) => t.name === branch.upstream);
  if (!tracking) return null;
  const res = await call("repo_compare", {
    projectId,
    pairs: [[branch.oid, tracking.oid]],
  });
  const pair = res?.[0];
  return pair ? { ahead: pair[0], behind: pair[1] } : null;
}

export function OverviewView({
  settings,
  selectedId,
  status: selectedStatus,
  onUpdateProjectMeta,
  onOpenProject,
  onToast,
}) {
  const [rows, setRows] = useState({});
  const [loading, setLoading] = useState(false);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  const [groupFilter, setGroupFilter] = useState("all");
  const [verifyingAll, setVerifyingAll] = useState(false);
  const [verifyProgress, setVerifyProgress] = useState({ done: 0, total: 0 });
  const [reportOpen, setReportOpen] = useState(false);
  const loadSeq = useRef(0);

  const projects = settings.projects;

  const patchRow = useCallback((id, patch) => {
    setRows((prev) => ({ ...prev, [id]: { ...(prev[id] || {}), ...patch } }));
  }, []);

  const loadOne = useCallback(
    async (project, seq) => {
      patchRow(project.id, { loading: true, error: null });
      try {
        const status = await call("repo_status", { projectId: project.id });
        let divergence = null;
        try {
          divergence = await localDivergence(project.id, status);
        } catch {
          divergence = null;
        }
        if (loadSeq.current === seq) {
          // 本地状态已变化，旧的远端核对结果（ahead/behind）不能再沿用
          patchRow(project.id, {
            status,
            divergence,
            loading: false,
            verified: null,
          });
        }
      } catch (err) {
        if (loadSeq.current === seq) {
          patchRow(project.id, { loading: false, error: String(err) });
        }
      }
    },
    [patchRow]
  );

  const loadAll = useCallback(async () => {
    const seq = ++loadSeq.current;
    setLoading(true);
    await Promise.all(projects.map((p) => loadOne(p, seq)));
    if (loadSeq.current === seq) setLoading(false);
  }, [projects, loadOne]);

  useEffect(() => {
    loadAll();
    return () => {
      // 让旧一轮在途请求的结果失效，避免分支切换后旧状态覆盖新状态
      loadSeq.current += 1;
    };
  }, [loadAll, selectedStatus?.head, selectedStatus?.branch]);

  const verifyRemote = useCallback(
    async (project, silent = false) => {
      const row = rows[project.id];
      let status = row?.status;
      if (!status) {
        // 初始状态尚未读取完成时，先补读一次再核对远端
        try {
          status = await call("repo_status", { projectId: project.id });
          patchRow(project.id, { status, loading: false, error: null });
        } catch (err) {
          patchRow(project.id, { loading: false, error: String(err) });
          if (!silent) onToast?.(String(err), "error");
          return "fail";
        }
      }
      const branch = currentBranch(status);
      if (!branch || !branch.remote) {
        if (!silent) onToast?.(`${project.name} 没有关联远端上游。`, "error");
        return "skip";
      }
      patchRow(project.id, { verifying: true });
      try {
        const remote = await callWithChannel(
          "remote_refresh",
          { projectId: project.id, name: branch.remote },
          () => {}
        );
        if (remote?.error) {
          patchRow(project.id, {
            verifying: false,
            verified: { error: remote.error, timestamp: remote.timestamp },
          });
          return "fail";
        }
        const ref = (remote?.refs || []).find((r) => r.name === branch.upstream);
        let counts = null;
        if (ref && ref.available) {
          const res = await call("repo_compare", {
            projectId: project.id,
            pairs: [[branch.oid, ref.oid]],
          });
          counts = res?.[0] || null;
        }
        patchRow(project.id, {
          verifying: false,
          verified: {
            timestamp: remote?.timestamp,
            ahead: counts ? counts[0] : null,
            behind: counts ? counts[1] : null,
            missing: !ref,
            historyError: remote?.history_error || null,
          },
        });
        return "ok";
      } catch (err) {
        patchRow(project.id, {
          verifying: false,
          verified: { error: String(err) },
        });
        return "fail";
      }
    },
    [rows, patchRow, onToast]
  );

  const verifyAll = async () => {
    setVerifyingAll(true);
    setVerifyProgress({ done: 0, total: projects.length });
    let ok = 0;
    let failed = 0;
    let skipped = 0;
    for (let index = 0; index < projects.length; index += 1) {
      const p = projects[index];
      // 逐个核对，避免同时发起大量网络请求；无远端的仓库静默跳过
      // eslint-disable-next-line no-await-in-loop
      const result = await verifyRemote(p, true);
      if (result === "ok") ok += 1;
      else if (result === "fail") failed += 1;
      else skipped += 1;
      setVerifyProgress({ done: index + 1, total: projects.length });
    }
    setVerifyingAll(false);
    onToast?.(
      `远端核对完成：成功 ${ok} 个，失败 ${failed} 个，跳过 ${skipped} 个`,
      failed ? "error" : "success"
    );
  };

  const view = useMemo(() => {
    return projects.map((p) => {
      const row = rows[p.id] || {};
      const files = row.status?.files?.length || 0;
      const conflict = row.status?.files?.some((f) => f.group === "conflict") || false;
      const verified = row.verified && !row.verified.error ? row.verified : null;
      const ahead = verified?.ahead ?? row.divergence?.ahead ?? 0;
      const behind = verified?.behind ?? row.divergence?.behind ?? 0;
      const meta = projectMeta(settings, p.id);
      return { project: p, row, files, conflict, ahead, behind, meta };
    });
  }, [projects, rows, settings]);

  const groupOptions = useMemo(() => {
    const names = new Set();
    for (const project of projects) {
      const { group } = projectMeta(settings, project.id);
      if (group) names.add(group);
    }
    return [
      { value: "all", label: "全部分组" },
      { value: "__none__", label: "未分组" },
      ...[...names]
        .sort((a, b) => a.localeCompare(b, "zh-CN"))
        .map((name) => ({ value: name, label: name })),
    ];
  }, [projects, settings]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return view
      .filter((v) => {
        if (q && !`${v.project.name} ${v.project.path}`.toLowerCase().includes(q)) {
          return false;
        }
        if (groupFilter === "__none__" && v.meta.group) return false;
        if (
          groupFilter !== "all" &&
          groupFilter !== "__none__" &&
          v.meta.group !== groupFilter
        ) {
          return false;
        }
        switch (filter) {
          case "changed":
            return v.files > 0;
          case "conflict":
            return v.conflict;
          case "ahead":
            return v.ahead > 0;
          case "behind":
            return v.behind > 0;
          default:
            return true;
        }
      })
      .sort((a, b) => {
        if (a.conflict !== b.conflict) return a.conflict ? -1 : 1;
        if ((a.files > 0) !== (b.files > 0)) return a.files > 0 ? -1 : 1;
        if (a.meta.pinned !== b.meta.pinned) return a.meta.pinned ? -1 : 1;
        const ga = a.meta.group || "";
        const gb = b.meta.group || "";
        if (ga !== gb) {
          if (!ga) return 1;
          if (!gb) return -1;
          return ga.localeCompare(gb, "zh-CN");
        }
        return a.project.name.localeCompare(b.project.name);
      });
  }, [view, query, filter, groupFilter]);

  const totals = useMemo(
    () => ({
      repos: projects.length,
      changed: view.filter((v) => v.files > 0).length,
      conflict: view.filter((v) => v.conflict).length,
      pending: view.filter((v) => v.ahead > 0 || v.behind > 0).length,
    }),
    [view, projects.length]
  );

  return (
    <div className="gc-stack">
      <div className="gc-view-head">
        <div>
          <h1 className="gc-large-title">多仓总览</h1>
          <div className="gc-view-meta">
            <span>集中查看所有已登记项目的分支、改动与远端分歧</span>
          </div>
        </div>
        <div className="gc-row-actions">
          <Button
            icon={<FileText strokeWidth={1.75} />}
            onClick={() => setReportOpen(true)}
          >
            开发报告
          </Button>
          <Button
            icon={<CloudCheck strokeWidth={1.75} />}
            loading={verifyingAll}
            onClick={verifyAll}
          >
            {verifyingAll
              ? `核对中 ${verifyProgress.done}/${verifyProgress.total}`
              : "核对全部远端"}
          </Button>
          <Button
            variant="filled"
            icon={<RefreshCw strokeWidth={1.75} />}
            loading={loading}
            onClick={loadAll}
          >
            刷新
          </Button>
        </div>
      </div>

      <div className="gc-stat-grid">
        <div className="gc-stat-card">
          <span className="gc-stat-label">已登记仓库</span>
          <span className="gc-stat-value">{totals.repos}</span>
          <span className="gc-stat-note">含父目录工作区</span>
        </div>
        <div className="gc-stat-card">
          <span className="gc-stat-label">有改动</span>
          <span className="gc-stat-value">{totals.changed}</span>
          <span className="gc-stat-note">存在未提交文件</span>
        </div>
        <div className="gc-stat-card">
          <span className="gc-stat-label">存在冲突</span>
          <span
            className="gc-stat-value"
            style={totals.conflict > 0 ? { color: "var(--apple-red)" } : undefined}
          >
            {totals.conflict}
          </span>
          <span className="gc-stat-note">需先解决冲突</span>
        </div>
        <div className="gc-stat-card">
          <span className="gc-stat-label">与远端有分歧</span>
          <span className="gc-stat-value">{totals.pending}</span>
          <span className="gc-stat-note">待推送或待拉取</span>
        </div>
      </div>

      <section className="gc-card">
        <div className="gc-card-header" style={{ flexWrap: "wrap" }}>
          <div style={{ flex: 1, minWidth: 200 }}>
            <SearchField
              aria-label="筛选仓库"
              placeholder="按名称或路径筛选…"
              value={query}
              onValueChange={setQuery}
            />
          </div>
          <div className="gc-overview-filters">
            <SegmentedControl
              aria-label="仓库状态筛选"
              size="sm"
              value={filter}
              onValueChange={setFilter}
              items={[
                { value: "all", label: "全部" },
                { value: "changed", label: "改动" },
                { value: "conflict", label: "冲突" },
                { value: "ahead", label: "推送" },
                { value: "behind", label: "拉取" },
              ]}
            />
            <Select
              aria-label="分组筛选"
              items={groupOptions}
              value={groupFilter}
              onValueChange={setGroupFilter}
            />
          </div>
        </div>

        {loading && Object.keys(rows).length === 0 ? (
          <div className="gc-empty">
            <Spinner aria-label="正在读取仓库状态" />
          </div>
        ) : filtered.length === 0 ? (
          <div className="gc-empty">
            <div className="gc-empty-title">没有符合条件的仓库</div>
          </div>
        ) : (
          <div className="gc-list">
            {filtered.map(({ project, row, files, conflict, ahead, behind, meta }) => {
              const isFolder = row.status?.kind === "folder";
              const verified = row.verified;
              return (
                <div
                  key={project.id}
                  className={`gc-list-row gc-overview-row ${
                    project.id === selectedId ? "is-active" : ""
                  }`}
                  style={{ cursor: "default" }}
                >
                  {isFolder || !project.gitExpected ? (
                    <Folder size={18} strokeWidth={1.75} aria-hidden="true" />
                  ) : (
                    <FolderGit2 size={18} strokeWidth={1.75} aria-hidden="true" />
                  )}
                  <button
                    type="button"
                    className="gc-icon-ghost"
                    aria-label={
                      meta.pinned ? `取消置顶 ${project.name}` : `置顶 ${project.name}`
                    }
                    title={meta.pinned ? "取消置顶" : "置顶"}
                    onClick={() =>
                      onUpdateProjectMeta?.(project.id, {
                        pinned: !meta.pinned,
                      })
                    }
                  >
                    <Star
                      size={15}
                      fill={meta.pinned ? "currentColor" : "none"}
                      strokeWidth={1.75}
                    />
                  </button>
                  <div className="gc-list-row-main">
                    <span className="gc-list-row-title">{project.name}</span>
                    <span className="gc-list-row-sub gc-mono">{project.path}</span>
                  </div>

                  <div className="gc-overview-tags">
                    {meta.group && (
                      <span className="gc-pill-tag">{meta.group}</span>
                    )}
                    {row.error ? (
                      <span className="gc-pill-tag red">读取失败</span>
                    ) : isFolder ? (
                      <span className="gc-pill-tag">父目录</span>
                    ) : row.loading && !row.status ? (
                      <Spinner size="sm" aria-label="读取中" />
                    ) : (
                      <>
                        <span className="gc-pill-tag blue">
                          {row.status?.branch || "分离 HEAD"}
                        </span>
                        {files > 0 && (
                          <span className={`gc-pill-tag ${conflict ? "red" : "orange"}`}>
                            {conflict ? "冲突 · " : ""}
                            {files} 个改动
                          </span>
                        )}
                        {ahead > 0 && (
                          <span className="gc-pill-tag green">
                            <ArrowUp size={11} aria-hidden="true" />
                            {ahead}
                          </span>
                        )}
                        {behind > 0 && (
                          <span className="gc-pill-tag orange">
                            <ArrowDown size={11} aria-hidden="true" />
                            {behind}
                          </span>
                        )}
                        {verified?.error ? (
                          <span className="gc-pill-tag red" title={verified.error}>
                            核对失败
                          </span>
                        ) : verified?.timestamp ? (
                          <span className="gc-pill-tag">
                            已核对 {relativeTime(verified.timestamp)}
                          </span>
                        ) : null}
                        {verified?.missing && (
                          <span className="gc-pill-tag orange">远端无此分支</span>
                        )}
                        {verified?.historyError && (
                          <span
                            className="gc-pill-tag orange"
                            title={verified.historyError}
                          >
                            远端历史不完整
                          </span>
                        )}
                      </>
                    )}
                  </div>

                  <div className="gc-row-actions">
                    {!isFolder && !row.error && currentBranch(row.status)?.remote && (
                      <Button
                        size="sm"
                        loading={row.verifying}
                        onClick={() => verifyRemote(project)}
                      >
                        核对远端
                      </Button>
                    )}
                    <Button size="sm" variant="filled" onClick={() => onOpenProject(project.id)}>
                      打开
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      <ReportModal
        open={reportOpen}
        onOpenChange={setReportOpen}
        settings={settings}
        onToast={onToast}
      />
    </div>
  );
}
