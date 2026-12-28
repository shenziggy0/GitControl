import { useEffect, useState } from "react";
import { Button, Modal, SearchField, SegmentedControl, Spinner } from "glisse";
import { GitBranch, GitCommitHorizontal } from "lucide-react";
import { call } from "../api/client.js";
import { mapConcurrent } from "../utils/async.js";
import { shortSha } from "../utils/format.js";

const INITIAL_RESULTS = 12;

export function CommandPalette({
  open,
  onOpenChange,
  project,
  projects,
  onJumpCommit,
  onOpenBranch,
  onSwitchView,
}) {
  const [query, setQuery] = useState("");
  const [scope, setScope] = useState("current");
  const [results, setResults] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [searchErrors, setSearchErrors] = useState([]);
  const [searchProgress, setSearchProgress] = useState({ done: 0, total: 0 });
  const [showAll, setShowAll] = useState(false);

  useEffect(() => {
    setShowAll(false);
  }, [query, open, scope, project?.id]);

  useEffect(() => {
    if (!open) {
      setResults([]);
      setError("");
      setSearchErrors([]);
      setLoading(false);
      return;
    }
    const targets =
      scope === "all"
        ? (projects || []).filter((p) => p.gitExpected !== false)
        : project
        ? [project]
        : [];
    if (targets.length === 0) {
      setResults([]);
      setError("");
      setSearchErrors([]);
      setLoading(false);
      return;
    }
    let active = true;
    const timer = setTimeout(async () => {
      setLoading(true);
      setError("");
      setSearchErrors([]);
      setSearchProgress({ done: 0, total: targets.length });
      const settled = await mapConcurrent(
        targets,
        4,
        (p) =>
          call("workspace_search", {
            repository: { projectId: p.id },
            query: query.trim() || "feat",
          }),
        (done, total) => {
          if (active) setSearchProgress({ done, total });
        },
        () => active
      );
      if (!active) return;
      const hits = [];
      const failures = [];
      settled.forEach((result, index) => {
        const target = targets[index];
        if (!result) return;
        if (result.status === "fulfilled") {
          for (const hit of result.value?.hits || []) {
            hits.push({
              ...hit,
              projectId: target.id,
              projectName: target.name,
            });
          }
        } else {
          failures.push(`${target.name}：${String(result.reason)}`);
        }
      });
      setResults(hits);
      setSearchErrors(failures);
      setLoading(false);
    }, 280);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [open, query, scope, project?.id, projects]);

  const visible = showAll ? results : results.slice(0, INITIAL_RESULTS);

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title="快速搜索"
      size="md"
    >
      <div className="gc-stack">
        <SearchField
          aria-label="搜索分支、提交或 SHA"
          placeholder="输入分支名、提交说明或 SHA…"
          value={query}
          onValueChange={setQuery}
        />

        <SegmentedControl
          aria-label="搜索范围"
          size="sm"
          value={scope}
          onValueChange={setScope}
          items={[
            { value: "current", label: "当前仓库" },
            { value: "all", label: "所有项目" },
          ]}
        />

        {error && <div className="gc-alert-banner error">{error}</div>}
        {searchErrors.length > 0 && (
          <div className="gc-alert-banner error">
            部分项目检索失败：{searchErrors.join("；")}
          </div>
        )}

        {loading ? (
          <div className="gc-empty" style={{ padding: "24px 12px" }}>
            <Spinner aria-label="正在搜索" />
            {searchProgress.total > 1 && (
              <span>
                正在搜索 {searchProgress.done}/{searchProgress.total} 个项目…
              </span>
            )}
          </div>
        ) : results.length === 0 ? (
          <div className="gc-empty" style={{ padding: "24px 12px" }}>
            <div className="gc-empty-title">没有匹配结果</div>
            <span>尝试输入提交关键字、分支名或至少 4 位 SHA</span>
          </div>
        ) : (
          <>
            {results.length > INITIAL_RESULTS && (
              <div className="gc-card-subtitle">
                共 {results.length} 项，当前显示 {visible.length} 项
              </div>
            )}
            <div className="gc-card" style={{ boxShadow: "none" }}>
              <div className="gc-list">
                {visible.map((hit, idx) =>
                  hit.branch ? (
                    <button
                      key={`b-${hit.projectId}-${hit.branch.name}-${idx}`}
                      type="button"
                      className="gc-list-row"
                      onClick={() => {
                        onOpenChange(false);
                        if (hit.projectId && hit.projectId !== project?.id) {
                          onOpenBranch?.(hit.projectId);
                        } else {
                          onSwitchView?.("operations");
                        }
                      }}
                    >
                      <GitBranch size={16} aria-hidden="true" />
                      <div className="gc-list-row-main">
                        <span className="gc-list-row-title">{hit.branch.name}</span>
                        <span className="gc-list-row-sub gc-mono">
                          {scope === "all" ? `${hit.projectName} · ` : ""}
                          {hit.cloud ? "远端分支" : "本地分支"} ·{" "}
                          {shortSha(hit.branch.oid)}
                        </span>
                      </div>
                    </button>
                  ) : (
                    <button
                      key={`c-${hit.projectId}-${hit.commit?.sha}-${idx}`}
                      type="button"
                      className="gc-list-row"
                      onClick={() => {
                        onOpenChange(false);
                        onJumpCommit?.(hit.commit, hit.projectId);
                      }}
                    >
                      <GitCommitHorizontal size={16} aria-hidden="true" />
                      <div className="gc-list-row-main">
                        <span className="gc-list-row-title">
                          {hit.commit?.subject}
                        </span>
                        <span className="gc-list-row-sub gc-mono">
                          {scope === "all" ? `${hit.projectName} · ` : ""}
                          {shortSha(hit.commit?.sha)} · {hit.commit?.author} ·{" "}
                          {hit.commit?.date}
                        </span>
                      </div>
                    </button>
                  )
                )}
              </div>
            </div>
            {results.length > INITIAL_RESULTS && (
              <Button size="sm" onClick={() => setShowAll((v) => !v)}>
                {showAll ? "收起结果" : `显示全部 ${results.length} 项`}
              </Button>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}
