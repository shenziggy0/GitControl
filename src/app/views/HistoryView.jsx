import { useEffect, useMemo, useRef, useState } from "react";
import { Button, Modal, SegmentedControl, Select, Spinner } from "glisse";
import { Bot, History } from "lucide-react";
import { call } from "../api/client.js";
import { CommitGraphList } from "../components/CommitGraphList.jsx";
import { DiffViewer } from "../components/DiffViewer.jsx";
import { shortSha } from "../utils/format.js";
import { commitFileKind } from "../utils/git.js";

const HISTORY_PAGE_SIZE = 200;

export function HistoryView({
  project,
  status,
  initialCommitSha,
  onAskAi,
  onRunAiTask,
  onRefresh,
  onToast,
}) {
  const [subMode, setSubMode] = useState("commits");
  const [commits, setCommits] = useState([]);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [loadMoreError, setLoadMoreError] = useState("");
  const [selectedCommit, setSelectedCommit] = useState(null);
  const loadedCountRef = useRef(0);
  const pageEpochRef = useRef(0);
  const loadingMoreRef = useRef(false);
  const loadMoreSentinelRef = useRef(null);
  const [commitFiles, setCommitFiles] = useState([]);
  const [selectedFile, setSelectedFile] = useState(null);
  const [diff, setDiff] = useState(null);
  const [diffLoading, setDiffLoading] = useState(false);

  const [baseOid, setBaseOid] = useState("");
  const [tipOid, setTipOid] = useState("");
  const [compareResult, setCompareResult] = useState(null);
  const [comparePatch, setComparePatch] = useState("");
  const [compareTruncated, setCompareTruncated] = useState(false);

  const [fileHist, setFileHist] = useState([]);
  const [fileHistPath, setFileHistPath] = useState("");
  const [restorePreview, setRestorePreview] = useState(null);
  const fileHistSeq = useRef(0);

  // 当前选中的提交或文件变化后，旧的文件演进列表和进行中的请求都作废
  useEffect(() => {
    fileHistSeq.current += 1;
    setFileHist([]);
    setFileHistPath("");
  }, [project?.id, selectedCommit?.sha, selectedFile?.path]);

  // 时间线必须覆盖所有本地分支，也包括远端跟踪分支（例如 origin/main、origin/docs/...）
  // 上独有的提交；只传 HEAD / 本地分支会漏掉这些分支的提交。
  const tips = useMemo(() => {
    if (!project || status?.kind !== "git") return [];
    return [
      ...new Set(
        [
          ...(status.head ? [status.head] : []),
          ...(status.local || []).map((b) => b.oid),
          ...(status.tracking || []).map((b) => b.oid),
        ].filter(Boolean)
      ),
    ];
  }, [project?.id, status?.kind, status?.head, status?.local, status?.tracking]);
  const tipsKey = tips.join(",");

  useEffect(() => {
    const epoch = ++pageEpochRef.current;
    loadedCountRef.current = 0;
    loadingMoreRef.current = false;
    setHasMore(false);
    setLoadingMore(false);
    setLoadMoreError("");
    if (!project || status?.kind !== "git") {
      setCommits([]);
      setLoading(false);
      return;
    }
    let active = true;
    setLoading(true);
    call("repo_history_page", {
      projectId: project.id,
      tips,
      skip: 0,
      limit: HISTORY_PAGE_SIZE,
    })
      .then(async (page) => {
        if (!active || epoch !== pageEpochRef.current) return;
        let rows = page?.commits || [];
        loadedCountRef.current = rows.length;
        setHasMore(Boolean(page?.hasMore) && rows.length > 0);
        // 搜索跳转到的提交不在当前页时，单独读取摘要并置顶
        if (initialCommitSha && !rows.some((c) => c.sha === initialCommitSha)) {
          try {
            const extra = await call("repo_commit_summary", {
              projectId: project.id,
              oid: initialCommitSha,
            });
            if (extra) rows = [extra, ...rows];
          } catch {
            // 忽略：找不到则回退到默认选中
          }
        }
        if (!active || epoch !== pageEpochRef.current) return;
        setCommits(rows);
        const pick =
          (initialCommitSha && rows.find((c) => c.sha === initialCommitSha)) ||
          rows[0] ||
          null;
        setSelectedCommit(pick);
        if (rows.length >= 2) {
          setTipOid(rows[0].sha);
          setBaseOid(rows[1].sha);
        }
      })
      .catch((err) => {
        if (active && epoch === pageEpochRef.current) {
          onToast?.(String(err), "error");
        }
      })
      .finally(() => {
        if (active && epoch === pageEpochRef.current) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [project?.id, tipsKey, initialCommitSha]);

  const loadMore = async () => {
    if (
      !project ||
      status?.kind !== "git" ||
      loadingMoreRef.current ||
      !hasMore
    ) {
      return;
    }
    const epoch = pageEpochRef.current;
    const skip = loadedCountRef.current;
    loadingMoreRef.current = true;
    setLoadingMore(true);
    setLoadMoreError("");
    try {
      const page = await call("repo_history_page", {
        projectId: project.id,
        tips,
        skip,
        limit: HISTORY_PAGE_SIZE,
      });
      if (epoch !== pageEpochRef.current) return;
      const rows = page?.commits || [];
      loadedCountRef.current = skip + rows.length;
      setHasMore(Boolean(page?.hasMore) && rows.length > 0);
      setCommits((prev) => {
        const seen = new Set(prev.map((c) => c.sha));
        const extra = rows.filter((c) => !seen.has(c.sha));
        return extra.length ? [...prev, ...extra] : prev;
      });
    } catch (err) {
      if (epoch === pageEpochRef.current) {
        setLoadMoreError(String(err));
        onToast?.(String(err), "error");
      }
    } finally {
      loadingMoreRef.current = false;
      if (epoch === pageEpochRef.current) setLoadingMore(false);
    }
  };

  // 普通时间线滚动到页面底部时自动加载下一页；失败后需手动重试
  useEffect(() => {
    if (!hasMore || loadingMore || loadMoreError) return undefined;
    const el = loadMoreSentinelRef.current;
    if (!el || typeof IntersectionObserver === "undefined") return undefined;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) loadMore();
      },
      { rootMargin: "240px" }
    );
    observer.observe(el);
    return () => observer.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasMore, loadingMore, loadMoreError, project?.id, tipsKey, initialCommitSha]);

  useEffect(() => {
    if (!project || !selectedCommit) {
      setCommitFiles([]);
      setSelectedFile(null);
      return;
    }
    let active = true;
    call("repo_detail", { projectId: project.id, oid: selectedCommit.sha })
      .then((rows) => {
        if (!active) return;
        setCommitFiles(rows || []);
        setSelectedFile(rows?.[0] || null);
      })
      .catch((err) => {
        if (active) onToast?.(String(err), "error");
      });
    return () => {
      active = false;
    };
  }, [project?.id, selectedCommit?.sha]);

  useEffect(() => {
    if (!project || !selectedCommit || !selectedFile) {
      setDiff(null);
      return;
    }
    let active = true;
    setDiffLoading(true);
    call("repo_patch", {
      projectId: project.id,
      oid: selectedCommit.sha,
      path: selectedFile.path,
      group: "commit",
      structured: true,
    })
      .then((res) => {
        if (active) setDiff(res);
      })
      .catch(() => {
        if (active) setDiff(null);
      })
      .finally(() => {
        if (active) setDiffLoading(false);
      });
    return () => {
      active = false;
    };
  }, [project?.id, selectedCommit?.sha, selectedFile?.path]);

  const handleExplainLine = (pick) => {
    if (!project || !selectedCommit || !selectedFile || !pick?.line) return;
    const lines = diff?.lines || [];
    const index = lines.indexOf(pick.line);
    const context =
      index >= 0
        ? lines
            .slice(Math.max(0, index - 4), index + 5)
            .map((l) => {
              const sign =
                l.kind === "add" ? "+" : l.kind === "remove" ? "-" : " ";
              return `${sign}${l.text}`;
            })
            .join("\n")
        : pick.line.text;
    const question = (
      `你正在解释 Git 仓库「${project.name}」历史提交 ${shortSha(
        selectedCommit.sha
      )} 中文件的一行改动。只输出解释，不要修改文件或执行 Git 命令。\n` +
      `提交：${selectedCommit.sha} ${selectedCommit.subject}\n` +
      `文件：${selectedFile.path}\n` +
      `${pick.oldSide ? "旧文件行号" : "新文件行号"}：${pick.number}\n` +
      `选中行：${pick.line.text}\n\n差异上下文：\n${context}\n\n` +
      "请用中文简洁解释这一行改动的含义、用途与可能影响。"
    ).slice(0, 29000);
    onRunAiTask?.({
      label: `AI 解释历史 ${shortSha(selectedCommit.sha)} · ${
        selectedFile.path
      } 第 ${pick.number} 行`,
      material: {
        question,
        purpose: "explain_line",
        selected: [],
        commitOid: null,
        paths: [selectedFile.path],
      },
    });
  };

  const handleCompare = async () => {
    if (!project || !baseOid || !tipOid) return;
    setComparePatch("");
    setCompareTruncated(false);
    try {
      const res = await call("compare_revisions", {
        projectId: project.id,
        base: baseOid,
        tip: tipOid,
        file: null,
      });
      setCompareResult(res);
    } catch (err) {
      onToast?.(String(err), "error");
    }
  };

  const handleCompareFile = async (path) => {
    if (!project || !baseOid || !tipOid) return;
    try {
      const res = await call("compare_revisions", {
        projectId: project.id,
        base: baseOid,
        tip: tipOid,
        file: path,
      });
      setComparePatch(res?.raw || "");
      setCompareTruncated(Boolean(res?.truncated));
    } catch (err) {
      onToast?.(String(err), "error");
    }
  };

  const handleLoadFileHistory = async (path) => {
    // 从当前选中的提交开始回溯；用 HEAD 会在查看旧提交时找不到当时存在的旧路径
    const start = selectedCommit?.sha || status?.head;
    if (!project || !start || !path) return;
    const seq = ++fileHistSeq.current;
    try {
      const rows = await call("file_history", {
        projectId: project.id,
        start,
        path,
      });
      if (seq !== fileHistSeq.current) return;
      setFileHist(rows || []);
      setFileHistPath(path);
    } catch (err) {
      if (seq === fileHistSeq.current) onToast?.(String(err), "error");
    }
  };

  const handlePreviewRestore = async (row) => {
    const targetPath = fileHistPath || selectedFile?.path;
    if (!project || !targetPath) return;
    try {
      const res = await call("revision_file", {
        projectId: project.id,
        oid: row.sha,
        // source 是该提交中的历史路径（重命名前可能不同），path 是当前工作区要写入的路径
        source: row.path,
        path: targetPath,
        expected: null,
        head: status?.head ?? null,
      });
      setRestorePreview({ row, targetPath, preview: res });
    } catch (err) {
      onToast?.(String(err), "error");
    }
  };

  const handleApplyRestore = async () => {
    if (!restorePreview) return;
    const { row, targetPath, preview } = restorePreview;
    try {
      await call("revision_file", {
        projectId: project.id,
        oid: row.sha,
        source: row.path,
        path: targetPath,
        expected: preview.version,
        head: status?.head ?? null,
      });
      onToast?.(`已恢复 ${targetPath}`, "success");
      setRestorePreview(null);
      await onRefresh?.();
    } catch (err) {
      onToast?.(String(err), "error");
    }
  };

  const commitOptions = commits.map((c) => ({
    value: c.sha,
    label: `${shortSha(c.sha)} · ${c.subject.slice(0, 28)}`,
  }));

  return (
    <div className="gc-stack">
      <div className="gc-view-head">
        <div>
          <h1 className="gc-large-title">历史与对比</h1>
          <div className="gc-view-meta">
            <span>
              {commits.length} 条提交{hasMore ? "（还有更早提交）" : ""}
            </span>
            {status?.tags?.length > 0 && (
              <span className="gc-pill-tag">{status.tags.length} 个标签</span>
            )}
          </div>
        </div>
        <SegmentedControl
          aria-label="历史视图模式"
          value={subMode}
          onValueChange={setSubMode}
          items={[
            { value: "commits", label: "提交记录" },
            { value: "compare", label: "版本对比" },
          ]}
        />
      </div>

      {loading ? (
        <section className="gc-card gc-empty">
          <Spinner aria-label="正在读取提交历史" />
        </section>
      ) : commits.length === 0 ? (
        <section className="gc-card gc-empty">
          <div className="gc-empty-title">暂无提交记录</div>
          <span>这个仓库还没有可读取的提交。</span>
        </section>
      ) : subMode === "commits" ? (
        <div className="gc-split-grid">
          <section className="gc-card">
            <div className="gc-card-header">
              <h2 className="gc-card-title">提交时间线</h2>
              <span className="gc-pill-tag">
                {commits.length}
                {hasMore ? "+" : ""}
              </span>
            </div>
            <CommitGraphList
              commits={commits}
              status={status}
              selectedSha={selectedCommit?.sha}
              onSelect={setSelectedCommit}
              resetKey={`${project?.id}:${tipsKey}:${initialCommitSha || ""}`}
              onNearEnd={() => {
                if (hasMore && !loadingMoreRef.current && !loadMoreError) {
                  loadMore();
                }
              }}
            />
            {loadMoreError && (
              <div className="gc-card-padded" style={{ paddingTop: 8 }}>
                <div className="gc-alert-banner error">
                  <span style={{ flex: 1 }}>
                    加载更早提交失败：{loadMoreError}
                  </span>
                  <Button size="sm" onClick={loadMore}>
                    重试
                  </Button>
                </div>
              </div>
            )}
            {hasMore && !loadMoreError && (
              <div className="gc-card-padded" style={{ paddingTop: 8 }}>
                <div className="gc-row-actions">
                  <Button size="sm" loading={loadingMore} onClick={loadMore}>
                    加载更早提交
                  </Button>
                  <span className="gc-card-subtitle">
                    已显示 {commits.length} 条 · 还有更早提交
                  </span>
                </div>
              </div>
            )}
            <div ref={loadMoreSentinelRef} aria-hidden="true" />
          </section>

          <div className="gc-stack">
            <section className="gc-card">
              <div className="gc-card-header">
                <div style={{ minWidth: 0 }}>
                  <h2 className="gc-card-title">
                    {selectedCommit ? selectedCommit.subject : "选择一次提交"}
                  </h2>
                  {selectedCommit && (
                    <div className="gc-card-subtitle gc-mono">
                      {shortSha(selectedCommit.sha)} · {selectedCommit.author} · {selectedCommit.date}
                    </div>
                  )}
                </div>
                {(selectedCommit || selectedFile) && (
                  <div className="gc-row-actions">
                    {selectedCommit && (
                      <Button
                        size="sm"
                        icon={<Bot strokeWidth={1.75} />}
                        onClick={() => onAskAi?.(selectedCommit)}
                      >
                        问 AI
                      </Button>
                    )}
                    {selectedFile && (
                      <Button
                        size="sm"
                        icon={<History strokeWidth={1.75} />}
                        onClick={() => handleLoadFileHistory(selectedFile.path)}
                      >
                        文件演进
                      </Button>
                    )}
                  </div>
                )}
              </div>
              {commitFiles.length > 0 && (
                <div className="gc-list gc-commit-files-scroll">
                  {commitFiles.map((f) => {
                    const kind = commitFileKind(f);
                    return (
                      <button
                        key={f.path}
                        type="button"
                        className={`gc-list-row ${
                          selectedFile?.path === f.path ? "is-active" : ""
                        }`}
                        onClick={() => setSelectedFile(f)}
                      >
                        <span className={`gc-status-code ${kind}`}>{kind}</span>
                        <div className="gc-list-row-main">
                          <span className="gc-list-row-title gc-mono">{f.path}</span>
                          {f.plus != null && (
                            <span className="gc-list-row-sub gc-mono">
                              {f.plus === "-" || f.minus === "-"
                                ? "二进制文件"
                                : `+${f.plus} / -${f.minus}`}
                            </span>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </section>

            <DiffViewer
              file={selectedFile}
              diff={diff}
              loading={diffLoading}
              error=""
              onExplainLine={handleExplainLine}
            />

            {fileHist.length > 0 && (
              <section className="gc-card">
                <div className="gc-card-header">
                  <h2 className="gc-card-title">单文件演进历史</h2>
                  <Button size="sm" onClick={() => setFileHist([])}>
                    收起
                  </Button>
                </div>
                <div className="gc-list">
                  {fileHist.map((row) => (
                    <div key={`${row.sha}-${row.path}`} className="gc-list-row">
                      <div className="gc-list-row-main">
                        <span className="gc-list-row-title">{row.subject}</span>
                        <span className="gc-list-row-sub gc-mono">
                          {shortSha(row.sha)} · {row.date} · {row.path}
                        </span>
                      </div>
                      <Button size="sm" onClick={() => handlePreviewRestore(row)}>
                        恢复预览
                      </Button>
                    </div>
                  ))}
                </div>
              </section>
            )}
          </div>
        </div>
      ) : (
        <div className="gc-stack">
          <section className="gc-card gc-card-padded">
            <div className="gc-form-grid">
              <div className="gc-field">
                <span className="gc-field-label">基准版本（Base）</span>
                <Select
                  aria-label="选择基准版本"
                  items={commitOptions}
                  value={baseOid}
                  onValueChange={setBaseOid}
                />
              </div>
              <div className="gc-field">
                <span className="gc-field-label">目标版本（Tip）</span>
                <Select
                  aria-label="选择目标版本"
                  items={commitOptions}
                  value={tipOid}
                  onValueChange={setTipOid}
                />
              </div>
            </div>
            {commitOptions.length < 2 && (
              <div className="gc-alert-banner" style={{ marginTop: 12 }}>
                需要至少两次提交才能进行版本对比。
              </div>
            )}
            <div className="gc-row-actions" style={{ marginTop: 12 }}>
              <Button
                variant="filled"
                disabled={commitOptions.length < 2}
                onClick={handleCompare}
              >
                生成对比
              </Button>
            </div>
          </section>

          {compareResult && (
            <div className="gc-split-grid">
              <section className="gc-card">
                <div className="gc-card-header">
                  <h2 className="gc-card-title">
                    变更文件（{compareResult.files?.length || 0}）
                  </h2>
                </div>
                <div className="gc-list">
                  {(compareResult.files || []).map((f) => (
                    <button
                      key={f.path}
                      type="button"
                      className="gc-list-row"
                      onClick={() => handleCompareFile(f.path)}
                    >
                      <span className={`gc-status-code ${f.kind || "M"}`}>
                        {f.kind || "M"}
                      </span>
                      <div className="gc-list-row-main">
                        <span className="gc-list-row-title gc-mono">{f.path}</span>
                        <span className="gc-list-row-sub gc-mono">
                          +{f.plus} / -{f.minus}
                        </span>
                      </div>
                    </button>
                  ))}
                </div>
              </section>

              <section className="gc-card gc-card-padded">
                <h2 className="gc-card-title" style={{ marginBottom: 10 }}>
                  {comparePatch ? "文件补丁" : "区间提交摘要"}
                </h2>
                {comparePatch ? (
                  <>
                    {compareTruncated && (
                      <div className="gc-alert-banner" style={{ marginBottom: 10 }}>
                        补丁内容过大，仅显示前一部分。
                      </div>
                    )}
                    <pre className="gc-code-block">{comparePatch}</pre>
                  </>
                ) : (
                  <div className="gc-stack">
                    {compareResult.more && (
                      <div className="gc-alert-banner">
                        区间内提交较多，摘要仅列出前 100 条。
                      </div>
                    )}
                    {(compareResult.subjects || []).map((s, idx) => (
                      <div key={idx} className="gc-mono" style={{ fontSize: 12 }}>
                        {s}
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>
          )}
        </div>
      )}

      <Modal
        open={Boolean(restorePreview)}
        onOpenChange={(open) => !open && setRestorePreview(null)}
        title="历史文件恢复预览"
        size="md"
        footer={
          <>
            <Button onClick={() => setRestorePreview(null)}>取消</Button>
            <Button variant="filled" onClick={handleApplyRestore}>
              确认恢复到工作区
            </Button>
          </>
        }
      >
        {restorePreview && (
          <div className="gc-stack">
            <div className="gc-card-subtitle gc-mono">
              {restorePreview.targetPath} ← {shortSha(restorePreview.row.sha)}
              {restorePreview.row.path !== restorePreview.targetPath
                ? `（历史路径：${restorePreview.row.path}）`
                : ""}
            </div>
            <div className="gc-field">
              <span className="gc-field-label">当前内容</span>
              <pre className="gc-code-block">{restorePreview.preview.before ?? "（不存在）"}</pre>
            </div>
            <div className="gc-field">
              <span className="gc-field-label">恢复后内容</span>
              <pre className="gc-code-block">{restorePreview.preview.after ?? "（空）"}</pre>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
