import { useEffect, useMemo, useState } from "react";
import { Button, Checkbox, Modal, Spinner } from "glisse";
import {
  ArrowUpFromLine,
  Bot,
  CheckCircle2,
  ChevronDown,
  FolderGit2,
  FolderOpen,
  GitBranch,
  RefreshCw,
} from "lucide-react";
import { call } from "../api/client.js";
import { DiffViewer } from "../components/DiffViewer.jsx";
import {
  changeKey,
  groupLabel,
  shortSha,
  statusCodeLabel,
} from "../utils/format.js";

const GROUP_ORDER = ["conflict", "staged", "unstaged", "untracked"];

export function ChangesView({
  project,
  status,
  onRefresh,
  onOpenChild,
  onOpenBranchSwitch,
  onRunAiTask,
  onToast,
}) {
  const [selectedFile, setSelectedFile] = useState(null);
  const [diff, setDiff] = useState(null);
  const [diffLoading, setDiffLoading] = useState(false);
  const [diffError, setDiffError] = useState("");
  const [blame, setBlame] = useState(null);
  const [blameLoading, setBlameLoading] = useState(false);

  const [checkedKeys, setCheckedKeys] = useState([]);
  const [commitMsg, setCommitMsg] = useState("");
  const [committing, setCommitting] = useState(false);
  const [lastRequestId, setLastRequestId] = useState(null);
  const [aiBusy, setAiBusy] = useState(false);
  const [aiProgress, setAiProgress] = useState(null);

  const [syncModalOpen, setSyncModalOpen] = useState(false);
  const [syncLoading, setSyncLoading] = useState(false);
  const [syncData, setSyncData] = useState(null);
  const [pushing, setPushing] = useState(false);

  const [childScan, setChildScan] = useState(null);
  const [childSummaries, setChildSummaries] = useState({});
  const [scanningChildren, setScanningChildren] = useState(false);

  // 切换项目时清空只属于上一个仓库的草稿/结果，避免串用
  useEffect(() => {
    setCommitMsg("");
    setLastRequestId(null);
    setBlame(null);
    setBlameLoading(false);
    setSyncModalOpen(false);
    setSyncData(null);
    setSyncLoading(false);
    setChildScan(null);
    setChildSummaries({});
  }, [project?.id]);

  const files = status?.files || [];
  const grouped = useMemo(() => {
    const map = {};
    for (const g of GROUP_ORDER) map[g] = [];
    for (const f of files) {
      if (!map[f.group]) map[f.group] = [];
      map[f.group].push(f);
    }
    return map;
  }, [files]);

  const handleAiTask = async (purpose) => {
    if (!project || aiBusy) return;
    const selected = files.filter((f) => checkedKeys.includes(changeKey(f)));
    if (selected.length === 0) {
      onToast?.("请先勾选至少一个改动文件。", "error");
      return;
    }
    if (purpose === "audit" && selected.length > 24) {
      onToast?.("AI 审查一次最多支持 24 个改动文件，请减少勾选。", "error");
      return;
    }
    setAiBusy(true);
    try {
      const intro =
        purpose === "audit"
          ? `你正在审查 Git 仓库「${project.name}」的未提交改动。只输出审查结论，不要修改文件或执行 Git 命令。\n当前分支：${status?.branch || "分离 HEAD"}\n请按严重程度说明正确性、安全、边界条件、回归风险与可维护性问题；没有发现问题也请明确说明。\n已选改动：${selected.length} 个文件。`
          : `你正在为 Git 仓库「${project.name}」生成中文提交说明。只输出简洁的提交说明正文，不要修改文件或执行 Git 命令。\n当前分支：${status?.branch || "分离 HEAD"}\n请用 1-2 句概括所选改动的主要目的和影响。\n已选改动：${selected.length} 个文件。`;
      const maxFiles = 12;
      const perFile = 2200;
      const maxTotal = 26000;
      const candidates = selected.slice(0, maxFiles);
      const omitted = selected.slice(maxFiles).map((change) => change.path);
      let diffDone = 0;
      setAiProgress({ done: 0, total: candidates.length });
      const patches = await Promise.all(
        candidates.map(async (change) => {
          try {
            const patch = await call("repo_patch", {
              projectId: project.id,
              oid: null,
              path: change.path,
              group: change.group,
              structured: true,
              stamp: change.stamp,
            });
            return { change, raw: patch?.raw || "" };
          } catch {
            return { change, raw: "（无法读取差异）" };
          } finally {
            diffDone += 1;
            setAiProgress({ done: diffDone, total: candidates.length });
          }
        })
      );
      const parts = [];
      let total = intro.length;
      for (const { change, raw } of patches) {
        if (total >= maxTotal) {
          omitted.push(change.path);
          continue;
        }
        const room = Math.max(0, maxTotal - total - change.path.length - 64);
        if (room <= 0) {
          omitted.push(change.path);
          continue;
        }
        const limit = Math.min(perFile, room);
        const body = raw.slice(0, limit);
        const text = `\n\n### ${change.path}（${change.group}）\n${body}${
          raw.length > limit ? "\n…（已截断）" : ""
        }`;
        parts.push(text);
        total += text.length;
      }
      let question = intro + parts.join("");
      if (omitted.length) {
        const note = `\n\n未包含在本次资料中的文件（${omitted.length} 个）：${omitted.join("、")}`;
        question += note.slice(0, Math.max(0, 29000 - question.length));
      }
      question = question.slice(0, 29000);
      onRunAiTask?.({
        label:
          purpose === "audit"
            ? `AI 审查 ${selected.length} 个改动`
            : `生成提交说明（${selected.length} 个改动）`,
        material: {
          question,
          purpose,
          selected,
          commitOid: null,
          paths: [],
        },
      });
    } finally {
      setAiBusy(false);
      setAiProgress(null);
    }
  };

  // Reset file selection when switching project or status changes
  useEffect(() => {
    if (!status || status.kind === "folder") {
      setSelectedFile(null);
      setDiff(null);
      setBlame(null);
      setCheckedKeys([]);
      return;
    }
    const stillExists =
      selectedFile &&
      files.some(
        (f) => f.path === selectedFile.path && f.group === selectedFile.group
      );
    const nextFile = stillExists ? selectedFile : files[0] || null;
    setSelectedFile(nextFile);
    setCheckedKeys((prev) => {
      const valid = new Set(files.map(changeKey));
      const kept = prev.filter((k) => valid.has(k));
      if (kept.length > 0) return kept;
      return files.filter((f) => f.group === "staged").map(changeKey);
    });
  }, [project?.id, status]);

  // Fetch diff preview for selected file
  useEffect(() => {
    if (!project || !selectedFile || status?.kind === "folder") {
      setDiff(null);
      return;
    }
    let active = true;
    setDiffLoading(true);
    setDiffError("");
    setBlame(null);
    call("repo_patch", {
      projectId: project.id,
      oid: null,
      path: selectedFile.path,
      group: selectedFile.group,
      structured: true,
      stamp: selectedFile.stamp,
    })
      .then((res) => {
        if (active) setDiff(res);
      })
      .catch((err) => {
        if (active) setDiffError(String(err));
      })
      .finally(() => {
        if (active) setDiffLoading(false);
      });
    return () => {
      active = false;
    };
  }, [project?.id, selectedFile?.path, selectedFile?.group, selectedFile?.stamp, status?.kind]);

  // Scan children when project is a folder workspace
  useEffect(() => {
    if (!project || status?.kind !== "folder") {
      setChildScan(null);
      setChildSummaries({});
      return;
    }
    let active = true;
    setScanningChildren(true);
    call("project_scan_children", { parentProjectId: project.id })
      .then(async (res) => {
        if (!active) return;
        setChildScan(res);
        const entries = await Promise.all(
          (res.repositories || []).map(async (repo) => {
            try {
              const summary = await call("project_child_summary", {
                parentProjectId: project.id,
                relativePath: repo.relativePath,
                scanId: res.scanId,
              });
              return [repo.relativePath, summary];
            } catch {
              return [repo.relativePath, null];
            }
          })
        );
        if (active) setChildSummaries(Object.fromEntries(entries));
      })
      .catch((err) => {
        if (active) onToast?.(String(err), "error");
      })
      .finally(() => {
        if (active) setScanningChildren(false);
      });
    return () => {
      active = false;
    };
  }, [project?.id, status?.kind]);

  const handleInspectLine = async ({ line, oldSide, number }) => {
    if (!project || !selectedFile) return;
    setBlameLoading(true);
    try {
      const origin = await call("repo_line_origin", {
        projectId: project.id,
        selection: {
          path: selectedFile.path,
          group: selectedFile.group,
          oid: null,
          stamp: selectedFile.stamp,
          head: status?.head ?? null,
          oldSide,
          number,
          text: line.text,
        },
      });
      setBlame({ origin });
    } catch (err) {
      setBlame({ error: String(err) });
    } finally {
      setBlameLoading(false);
    }
  };

  const handleExplainLine = async (pick) => {
    if (!project || !selectedFile || !pick?.line || aiBusy) return;
    setAiBusy(true);
    try {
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
        `你正在解释 Git 仓库「${project.name}」工作区差异中的一行改动。只输出解释，不要修改文件或执行 Git 命令。\n当前分支：${status?.branch || "分离 HEAD"}\n文件：${selectedFile.path}（${selectedFile.group}）\n${
          pick.oldSide ? "旧文件行号" : "新文件行号"
        }：${pick.number}\n选中行：${pick.line.text}\n\n差异上下文：\n${context}\n\n请用中文简洁解释这一行改动的含义、用途与可能影响。`
      ).slice(0, 29000);
      onRunAiTask?.({
        label: `AI 解释 ${selectedFile.path} 第 ${pick.number} 行`,
        material: {
          question,
          purpose: "explain_line",
          selected: [],
          commitOid: null,
          paths: [selectedFile.path],
        },
      });
    } finally {
      setAiBusy(false);
    }
  };

  const handleToggleCheck = (change, checked) => {
    const key = changeKey(change);
    setCheckedKeys((prev) =>
      checked ? [...new Set([...prev, key])] : prev.filter((k) => k !== key)
    );
  };

  const handleCommit = async () => {
    if (!project || !status || committing) return;
    const selected = files.filter((f) => checkedKeys.includes(changeKey(f)));
    if (selected.length === 0) {
      onToast?.("请先勾选至少一个要提交的文件。", "error");
      return;
    }
    if (!commitMsg.trim()) {
      onToast?.("请输入提交说明。", "error");
      return;
    }
    const requestId =
      typeof crypto !== "undefined" && crypto.randomUUID
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
    setCommitting(true);
    setLastRequestId(requestId);
    try {
      const oid = await call("repo_commit_selected", {
        projectId: project.id,
        requestId,
        branch: status.branch ?? null,
        head: status.head ?? null,
        selected,
        message: commitMsg.trim(),
      });
      setCommitMsg("");
      onToast?.(`已提交 ${shortSha(oid)}`, "success");
      await onRefresh();
    } catch (err) {
      onToast?.(String(err), "error");
    } finally {
      setCommitting(false);
    }
  };

  const handleVerifyOutcome = async () => {
    if (!project || !lastRequestId) return;
    try {
      const oid = await call("repo_commit_outcome", {
        projectId: project.id,
        requestId: lastRequestId,
      });
      onToast?.(oid ? `已确认提交 ${shortSha(oid)}` : "暂无提交结果记录", "success");
    } catch (err) {
      onToast?.(String(err), "error");
    }
  };

  const handleOpenSync = async () => {
    if (!project) return;
    setSyncModalOpen(true);
    setSyncLoading(true);
    setSyncData(null);
    try {
      const res = await call("repo_sync_preview", {
        projectId: project.id,
        pushing: true,
      });
      setSyncData(res);
    } catch (err) {
      onToast?.(String(err), "error");
      setSyncModalOpen(false);
    } finally {
      setSyncLoading(false);
    }
  };

  const handlePush = async () => {
    if (!project || !syncData?.token) return;
    setPushing(true);
    try {
      const msg = await call("repo_push", {
        projectId: project.id,
        token: syncData.token,
      });
      onToast?.(msg || "推送完成", "success");
      setSyncModalOpen(false);
      await onRefresh();
    } catch (err) {
      onToast?.(String(err), "error");
    } finally {
      setPushing(false);
    }
  };

  if (status?.kind === "folder") {
    return (
      <div className="gc-stack">
        <div className="gc-view-head">
          <div>
            <h1 className="gc-large-title">{project?.name}</h1>
            <div className="gc-view-meta">
              <span className="gc-pill-tag blue">父目录工作区</span>
              <span className="gc-mono">{project?.path}</span>
            </div>
          </div>
          <Button icon={<RefreshCw strokeWidth={1.75} />} onClick={onRefresh}>
            刷新
          </Button>
        </div>

        <section className="gc-card">
          <div className="gc-card-header">
            <div>
              <h2 className="gc-card-title">子仓库巡检</h2>
              <div className="gc-card-subtitle">
                自动扫描当前父目录下的独立 Git 仓库，点击即可登记打开
              </div>
            </div>
            {childScan?.unreadableCount > 0 && (
              <span className="gc-pill-tag orange">
                {childScan.unreadableCount} 个目录不可读
              </span>
            )}
          </div>

          {scanningChildren ? (
            <div className="gc-empty">
              <Spinner aria-label="正在扫描子仓库" />
              <div className="gc-empty-title">正在扫描子仓库…</div>
            </div>
          ) : !childScan?.repositories?.length ? (
            <div className="gc-empty">
              <FolderOpen size={28} strokeWidth={1.6} aria-hidden="true" />
              <div className="gc-empty-title">未发现子 Git 仓库</div>
            </div>
          ) : (
            <div className="gc-list">
              {childScan.repositories.map((repo) => {
                const info = childSummaries[repo.relativePath];
                return (
                  <div key={repo.relativePath} className="gc-list-row">
                    <FolderGit2 size={18} strokeWidth={1.75} aria-hidden="true" />
                    <div className="gc-list-row-main">
                      <span className="gc-list-row-title gc-mono">
                        {repo.relativePath}
                      </span>
                      <span className="gc-list-row-sub">
                        {info
                          ? `${info.branch || "分离 HEAD"} · ${info.files} 个改动${
                              info.ahead != null ? ` · 领先 ${info.ahead}` : ""
                            }`
                          : "等待读取摘要"}
                      </span>
                    </div>
                    <Button
                      size="sm"
                      variant={repo.projectId ? "glass" : "filled"}
                      onClick={() =>
                        onOpenChild?.(project.id, repo.relativePath, childScan.scanId)
                      }
                    >
                      {repo.projectId ? "打开" : "登记并打开"}
                    </Button>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>
    );
  }

  const stagedCount = grouped.staged.length;
  const unstagedCount = grouped.unstaged.length;
  const untrackedCount = grouped.untracked.length;
  const conflictCount = grouped.conflict.length;

  return (
    <div className="gc-stack">
      <div className="gc-view-head">
        <div>
          <h1 className="gc-large-title">变更与提交</h1>
          <div className="gc-view-meta">
            <button
              type="button"
              className="gc-pill-tag blue gc-branch-switch-trigger"
              onClick={() => onOpenBranchSwitch?.()}
              aria-label="切换分支"
              title="切换分支"
            >
              <GitBranch size={12} aria-hidden="true" />
              {status?.branch || "分离 HEAD"}
              <ChevronDown size={12} aria-hidden="true" />
            </button>
            <span className="gc-mono">{shortSha(status?.head)}</span>
            {status?.operation_in_progress && (
              <span className="gc-pill-tag orange">有未完成的 Git 操作</span>
            )}
          </div>
        </div>
        <div className="gc-row-actions">
          <Button icon={<RefreshCw strokeWidth={1.75} />} onClick={onRefresh}>
            刷新
          </Button>
          <Button
            variant="filled"
            icon={<ArrowUpFromLine strokeWidth={1.75} />}
            onClick={handleOpenSync}
          >
            推送预览
          </Button>
        </div>
      </div>

      <div className="gc-stat-grid">
        <div className="gc-stat-card">
          <span className="gc-stat-label">已暂存</span>
          <span className="gc-stat-value">{stagedCount}</span>
          <span className="gc-stat-note">可直接纳入本次提交</span>
        </div>
        <div className="gc-stat-card">
          <span className="gc-stat-label">未暂存</span>
          <span className="gc-stat-value">{unstagedCount}</span>
          <span className="gc-stat-note">工作区已修改文件</span>
        </div>
        <div className="gc-stat-card">
          <span className="gc-stat-label">未跟踪</span>
          <span className="gc-stat-value">{untrackedCount}</span>
          <span className="gc-stat-note">新增但未入库文件</span>
        </div>
        <div className="gc-stat-card">
          <span className="gc-stat-label">存在冲突</span>
          <span
            className="gc-stat-value"
            style={conflictCount > 0 ? { color: "var(--apple-red)" } : undefined}
          >
            {conflictCount}
          </span>
          <span className="gc-stat-note">
            {conflictCount > 0 ? "请先在终端解决冲突" : "工作区无冲突"}
          </span>
        </div>
      </div>

      <div className="gc-split-grid">
        <div className="gc-stack">
          <section className="gc-card" aria-label="文件改动列表">
            <div className="gc-card-header">
              <div>
                <h2 className="gc-card-title">文件清单</h2>
                <div className="gc-card-subtitle">
                  共 {files.length} 条记录 · 已勾选 {checkedKeys.length} 项
                </div>
              </div>
              {files.length > 0 && (
                <Button
                  size="sm"
                  onClick={() =>
                    setCheckedKeys(
                      checkedKeys.length === files.length
                        ? []
                        : files.map(changeKey)
                    )
                  }
                >
                  {checkedKeys.length === files.length ? "全不选" : "全选"}
                </Button>
              )}
            </div>

            {files.length === 0 ? (
              <div className="gc-empty">
                <CheckCircle2 size={28} strokeWidth={1.6} aria-hidden="true" />
                <div className="gc-empty-title">工作区干净</div>
                <span>当前没有待提交的修改。</span>
              </div>
            ) : (
              <div>
                {GROUP_ORDER.filter((g) => grouped[g].length > 0).map((group) => (
                  <div key={group}>
                    <div className="gc-group-label">
                      <span>{groupLabel(group)}</span>
                      <span className="gc-mono">{grouped[group].length}</span>
                    </div>
                    <div className="gc-list">
                      {grouped[group].map((change) => {
                        const key = changeKey(change);
                        const isActive =
                          selectedFile?.path === change.path &&
                          selectedFile?.group === change.group;
                        return (
                          <div
                            key={key}
                            role="button"
                            tabIndex={0}
                            className={`gc-list-row ${isActive ? "is-active" : ""}`}
                            onClick={() => setSelectedFile(change)}
                            onKeyDown={(e) => {
                              if (e.target !== e.currentTarget) return;
                              if (e.key === "Enter" || e.key === " ") {
                                e.preventDefault();
                                setSelectedFile(change);
                              }
                            }}
                          >
                            <div onClick={(e) => e.stopPropagation()}>
                              <Checkbox
                                checked={checkedKeys.includes(key)}
                                onCheckedChange={(checked) =>
                                  handleToggleCheck(change, Boolean(checked))
                                }
                              />
                            </div>
                            <span
                              className={`gc-status-code ${change.code}`}
                              title={statusCodeLabel(change.code)}
                            >
                              {change.code}
                            </span>
                            <div className="gc-list-row-main">
                              <span className="gc-list-row-title gc-mono" title={change.path}>
                                {change.path}
                              </span>
                              <span className="gc-list-row-sub">
                                {change.old
                                  ? `由 ${change.old} ${statusCodeLabel(change.code)}`
                                  : statusCodeLabel(change.code)}
                              </span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="gc-card gc-card-padded" aria-label="提交面板">
            <div className="gc-stack">
              <div className="gc-field">
                <label className="gc-field-label" htmlFor="commit-message">
                  提交说明（选中 {checkedKeys.length} 个文件）
                </label>
                <textarea
                  id="commit-message"
                  className="gc-textarea"
                  placeholder="用简短中文说明本次改动的目的…"
                  value={commitMsg}
                  onChange={(e) => setCommitMsg(e.target.value)}
                  onKeyDown={(e) => {
                    if (
                      (e.metaKey || e.ctrlKey) &&
                      e.key === "Enter" &&
                      !e.nativeEvent.isComposing
                    ) {
                      e.preventDefault();
                      handleCommit();
                    }
                  }}
                />
              </div>
              <div className="gc-row-actions">
                <Button
                  size="sm"
                  icon={<Bot strokeWidth={1.75} />}
                  loading={aiBusy}
                  disabled={checkedKeys.length === 0}
                  onClick={() => handleAiTask("audit")}
                >
                  AI 审查
                </Button>
                <Button
                  size="sm"
                  icon={<Bot strokeWidth={1.75} />}
                  loading={aiBusy}
                  disabled={checkedKeys.length === 0}
                  onClick={() => handleAiTask("commit_message")}
                >
                  生成提交说明
                </Button>
                {aiBusy && aiProgress && (
                  <span className="gc-card-subtitle">
                    正在读取差异 {aiProgress.done}/{aiProgress.total}…
                  </span>
                )}
              </div>
              <div className="gc-row-actions" style={{ justifyContent: "space-between" }}>
                {lastRequestId ? (
                  <Button size="sm" onClick={handleVerifyOutcome}>
                    核对上次提交
                  </Button>
                ) : (
                  <span className="gc-card-subtitle">基于当前 HEAD 幂等提交</span>
                )}
                <Button
                  variant="filled"
                  loading={committing}
                  disabled={checkedKeys.length === 0 || !commitMsg.trim()}
                  onClick={handleCommit}
                >
                  提交已选改动
                </Button>
              </div>
            </div>
          </section>
        </div>

        <DiffViewer
          file={selectedFile}
          diff={diff}
          loading={diffLoading}
          error={diffError}
          blame={blame}
          blameLoading={blameLoading}
          onInspectLine={handleInspectLine}
          onExplainLine={handleExplainLine}
          onClearBlame={() => setBlame(null)}
        />
      </div>

      <Modal
        open={syncModalOpen}
        onOpenChange={setSyncModalOpen}
        title="推送预览与确认"
        size="md"
        footer={
          <>
            <Button onClick={() => setSyncModalOpen(false)}>取消</Button>
            <Button
              variant="filled"
              disabled={!syncData?.preview?.canPush}
              loading={pushing}
              onClick={handlePush}
            >
              确认推送
            </Button>
          </>
        }
      >
        {syncLoading || !syncData?.preview ? (
          <div className="gc-empty">
            <Spinner aria-label="正在核对远端状态" />
            <div className="gc-empty-title">正在读取远端对比…</div>
          </div>
        ) : (
          <div className="gc-stack">
            <div className="gc-card-subtitle">
              {syncData.preview.branch} →{" "}
              <span className="gc-mono">{syncData.preview.target}</span>
              （共 {syncData.preview.total} 个待推送提交）
            </div>
            <div className="gc-card" style={{ boxShadow: "none" }}>
              <div className="gc-list">
                {syncData.preview.commits.map((c) => (
                  <div key={c.sha} className="gc-list-row" style={{ cursor: "default" }}>
                    <div className="gc-list-row-main">
                      <span className="gc-list-row-title">{c.subject}</span>
                      <span className="gc-list-row-sub gc-mono">
                        {shortSha(c.sha)} · {c.author} · {c.date}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
