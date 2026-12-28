import { useEffect, useMemo, useRef, useState } from "react";
import { Button, Dialog, Input, Modal, Progress, Spinner } from "glisse";
import {
  Archive,
  GitBranch,
  Layers,
  RotateCcw,
  Tag as TagIcon,
  Trash2,
} from "lucide-react";
import { call } from "../api/client.js";
import {
  OPERATIONS,
  OperationFormModal,
} from "../components/OperationFormModal.jsx";
import { formatBytes, formatTimestamp, shortSha } from "../utils/format.js";

const OP_GROUPS = [
  { title: "分支", keys: ["create", "switch", "rename", "delete"] },
  { title: "同步与合并", keys: ["fetch", "pull", "merge", "rebase"] },
  { title: "提交与历史", keys: ["undo", "pick", "saveStash", "tag"] },
  { title: "工作树与标签", keys: ["addTree", "deleteTag"] },
];

// 无需填写参数、直接生成预览的操作
const DIRECT_OPS = new Set(["pull", "undo"]);

function pointKind(key) {
  return key.split("/").pop();
}

function snapshotKindLabel(kind) {
  switch (kind) {
    case "add":
      return "新增";
    case "remove":
      return "删除";
    case "modify":
      return "修改";
    default:
      return kind || "变更";
  }
}

function pointKindLabel(kind) {
  switch (kind) {
    case "head":
      return "切换/合并前的提交";
    case "branch":
      return "被改动的分支";
    case "tree":
      return "被移除的工作树";
    case "tag":
      return "被删除的标签";
    case "stash":
      return "被删除的 Stash";
    default:
      return kind;
  }
}

export function OperationsView({ project, status, onRefreshRepo, onToast }) {
  const [inventory, setInventory] = useState(null);
  const [commits, setCommits] = useState([]);
  const [loading, setLoading] = useState(false);

  const [form, setForm] = useState(null); // { opKey, preset }
  const [opPreview, setOpPreview] = useState(null);
  const [opBusy, setOpBusy] = useState(false);
  const [showAllLog, setShowAllLog] = useState(false);

  const [snapData, setSnapData] = useState({ items: [], bytes: 0, limit: 1 });
  const [snapName, setSnapName] = useState("");
  const [snapView, setSnapView] = useState(null); // { snap, rows, row, file }
  const [deleteSnap, setDeleteSnap] = useState(null);
  const loadSeq = useRef(0);

  const loadAll = async () => {
    if (!project) return;
    const seq = ++loadSeq.current;
    setLoading(true);
    try {
      const [inv, snaps] = await Promise.all([
        call("repo_operations", { projectId: project.id }),
        call("snapshot_list", { projectId: project.id }),
      ]);
      if (seq !== loadSeq.current) return;
      setInventory(inv);
      setSnapData(snaps);
      const tips = [
        ...(inv.repo?.head ? [inv.repo.head] : []),
        ...(inv.repo?.local || []).map((b) => b.oid),
      ].filter(Boolean);
      if (tips.length) {
        call("repo_history", { projectId: project.id, tips })
          .then((list) => {
            if (seq === loadSeq.current) setCommits(list || []);
          })
          .catch(() => {
            if (seq === loadSeq.current) setCommits([]);
          });
      } else {
        setCommits([]);
      }
    } catch (err) {
      if (seq === loadSeq.current) onToast?.(String(err), "error");
    } finally {
      if (seq === loadSeq.current) setLoading(false);
    }
  };

  // 顶栏可在当前页直接切换分支；HEAD/分支变化后必须重读操作库存
  useEffect(() => {
    loadAll();
    return () => {
      // 丢弃上一轮在途结果，避免旧分支的库存覆盖新分支
      loadSeq.current += 1;
    };
  }, [
    project?.id,
    status?.head,
    status?.branch,
    status?.operation_in_progress,
  ]);

  const requestPreview = async (request) => {
    setOpBusy(true);
    try {
      const preview = await call("operation_preview", {
        projectId: project.id,
        request,
      });
      setOpPreview(preview);
      setForm(null);
    } catch (err) {
      onToast?.(String(err), "error");
    } finally {
      setOpBusy(false);
    }
  };

  const openOp = (opKey, preset) => {
    if (DIRECT_OPS.has(opKey)) {
      requestPreview({
        kind: opKey,
        target: preset?.target ?? "",
        name: preset?.name ?? "",
      });
      return;
    }
    setForm({ opKey, preset });
  };

  const applyOperation = async () => {
    if (!opPreview) return;
    setOpBusy(true);
    try {
      const msg = await call("operation_apply", {
        projectId: project.id,
        token: opPreview.token,
      });
      onToast?.(msg || "操作完成", "success");
      setOpPreview(null);
      await loadAll();
      await onRefreshRepo?.();
    } catch (err) {
      onToast?.(String(err), "error");
    } finally {
      setOpBusy(false);
    }
  };

  const handleCreateSnapshot = async () => {
    if (!project) return;
    try {
      await call("snapshot_create", {
        projectId: project.id,
        name: snapName.trim() || "手动快照",
      });
      setSnapName("");
      onToast?.("已创建工作区快照", "success");
      await loadAll();
    } catch (err) {
      onToast?.(String(err), "error");
    }
  };

  const handleOpenSnapshot = async (snap) => {
    try {
      const rows = await call("snapshot_preview", {
        projectId: project.id,
        snapshotId: snap.id,
        path: null,
      });
      setSnapView({ snap, rows: Array.isArray(rows) ? rows : [], row: null, file: null });
    } catch (err) {
      onToast?.(String(err), "error");
    }
  };

  const handleCompareSnapshotFile = async (row) => {
    if (!snapView) return;
    try {
      const file = await call("snapshot_preview", {
        projectId: project.id,
        snapshotId: snapView.snap.id,
        path: row.path,
      });
      setSnapView((prev) => (prev ? { ...prev, row, file } : prev));
    } catch (err) {
      onToast?.(String(err), "error");
    }
  };

  const handleRestoreSnapshotFile = async () => {
    if (!snapView?.row || !snapView.file) return;
    try {
      await call("snapshot_restore_file", {
        projectId: project.id,
        snapshotId: snapView.snap.id,
        path: snapView.row.path,
        version: snapView.file.version,
      });
      onToast?.(`已从快照恢复 ${snapView.row.path}`, "success");
      setSnapView((prev) => (prev ? { ...prev, row: null, file: null } : prev));
      await loadAll();
      await onRefreshRepo?.();
    } catch (err) {
      onToast?.(String(err), "error");
    }
  };

  const handleDeleteSnapshot = async () => {
    if (!deleteSnap) return;
    try {
      await call("snapshot_delete", {
        projectId: project.id,
        snapshotId: deleteSnap.id,
      });
      setDeleteSnap(null);
      onToast?.("已删除快照", "success");
      await loadAll();
    } catch (err) {
      onToast?.(String(err), "error");
    }
  };

  const usageRatio =
    snapData.limit > 0 ? Math.min(1, snapData.bytes / snapData.limit) : 0;
  const repo = inventory?.repo;
  const logRows = useMemo(() => {
    const all = inventory?.log || [];
    return showAllLog ? all : all.slice(0, 12);
  }, [inventory, showAllLog]);

  return (
    <div className="gc-stack">
      <div className="gc-view-head">
        <div>
          <h1 className="gc-large-title">操作与快照</h1>
          <div className="gc-view-meta">
            <span>所有写操作均采用预览 + 一次性确认令牌机制</span>
          </div>
        </div>
        <Button onClick={loadAll}>刷新状态</Button>
      </div>

      {inventory?.blocked && (
        <div className="gc-alert-banner">{inventory.blocked}</div>
      )}

      {loading && !inventory ? (
        <section className="gc-card gc-empty">
          <Spinner aria-label="正在读取仓库操作状态" />
        </section>
      ) : (
        <div className="gc-split-grid equal">
          <div className="gc-stack">
            <section className="gc-card gc-card-padded">
              <h2 className="gc-card-title" style={{ marginBottom: 4 }}>
                Git 安全操作
              </h2>
              <div className="gc-card-subtitle" style={{ marginBottom: 12 }}>
                当前分支 {repo?.branch || "分离 HEAD"} · 先预览，再一次性确认执行
              </div>
              {OP_GROUPS.map((group) => (
                <div key={group.title} className="gc-op-section">
                  <div className="gc-op-section-title">{group.title}</div>
                  <div className="gc-op-grid">
                    {group.keys.map((key) => (
                      <button
                        key={key}
                        type="button"
                        className="gc-op-tile"
                        onClick={() => openOp(key)}
                      >
                        <strong>{OPERATIONS[key].label}</strong>
                        <span>{OPERATIONS[key].desc}</span>
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </section>

            <section className="gc-card">
              <div className="gc-card-header">
                <h2 className="gc-card-title">储藏栈（Stash）</h2>
                <span className="gc-pill-tag">{inventory?.stashes?.length || 0}</span>
              </div>
              {!inventory?.stashes?.length ? (
                <div className="gc-empty" style={{ padding: "22px 16px" }}>
                  <span>暂无 Stash 记录</span>
                </div>
              ) : (
                <div className="gc-list">
                  {inventory.stashes.map((s) => (
                    <div key={s.key} className="gc-list-row" style={{ cursor: "default" }}>
                      <Layers size={16} aria-hidden="true" />
                      <div className="gc-list-row-main">
                        <span className="gc-list-row-title">{s.label}</span>
                        <span className="gc-list-row-sub gc-mono">
                          {s.key} · {shortSha(s.oid)}
                        </span>
                      </div>
                      <Button
                        size="sm"
                        onClick={() =>
                          requestPreview({ kind: "applyStash", target: s.key, name: "" })
                        }
                      >
                        应用
                      </Button>
                      <Button
                        size="sm"
                        destructive
                        icon={<Trash2 strokeWidth={1.75} />}
                        aria-label={`删除 ${s.key}`}
                        onClick={() =>
                          requestPreview({ kind: "dropStash", target: s.key, name: "" })
                        }
                      />
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="gc-card">
              <div className="gc-card-header">
                <h2 className="gc-card-title">标签</h2>
                <span className="gc-pill-tag">{repo?.tags?.length || 0}</span>
              </div>
              {!repo?.tags?.length ? (
                <div className="gc-empty" style={{ padding: "22px 16px" }}>
                  <span>暂无标签</span>
                </div>
              ) : (
                <div className="gc-list gc-list-scroll">
                  {repo.tags.map((t) => (
                    <div key={t.name} className="gc-list-row" style={{ cursor: "default" }}>
                      <TagIcon size={16} aria-hidden="true" />
                      <div className="gc-list-row-main">
                        <span className="gc-list-row-title">{t.name}</span>
                        <span className="gc-list-row-sub gc-mono">
                          {t.oid ? shortSha(t.oid) : "非提交标签"}
                        </span>
                      </div>
                      <Button
                        size="sm"
                        destructive
                        icon={<Trash2 strokeWidth={1.75} />}
                        aria-label={`删除标签 ${t.name}`}
                        onClick={() =>
                          requestPreview({ kind: "deleteTag", target: t.name, name: "" })
                        }
                      />
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="gc-card">
              <div className="gc-card-header">
                <h2 className="gc-card-title">关联工作树</h2>
                <span className="gc-pill-tag">{inventory?.trees?.length || 0}</span>
              </div>
              <div className="gc-list">
                {(inventory?.trees || []).map((t) => (
                  <div key={t.path} className="gc-list-row" style={{ cursor: "default" }}>
                    <GitBranch size={16} aria-hidden="true" />
                    <div className="gc-list-row-main">
                      <span className="gc-list-row-title">{t.branch || "分离 HEAD"}</span>
                      <span className="gc-list-row-sub gc-mono">{t.path}</span>
                    </div>
                    {t.removable && (
                      <Button
                        size="sm"
                        destructive
                        onClick={() =>
                          requestPreview({ kind: "removeTree", target: t.path, name: "" })
                        }
                      >
                        移除
                      </Button>
                    )}
                  </div>
                ))}
              </div>
            </section>
          </div>

          <div className="gc-stack">
            <section className="gc-card">
              <div className="gc-card-header">
                <div>
                  <h2 className="gc-card-title">本地工作区快照</h2>
                  <div className="gc-card-subtitle">
                    已用 {formatBytes(snapData.bytes)} / {formatBytes(snapData.limit)}
                  </div>
                </div>
                <Archive size={18} aria-hidden="true" />
              </div>

              <div
                className="gc-card-padded"
                style={{ borderBottom: "0.5px solid var(--apple-separator)" }}
              >
                <div className="gc-stack">
                  <Progress aria-label="快照存储用量" value={usageRatio} />
                  <div className="gc-row-actions">
                    <div style={{ flex: 1, minWidth: 160 }}>
                      <Input
                        aria-label="新快照名称"
                        placeholder="输入快照备注（如：重构前）"
                        value={snapName}
                        onValueChange={setSnapName}
                      />
                    </div>
                    <Button variant="filled" onClick={handleCreateSnapshot}>
                      创建快照
                    </Button>
                  </div>
                </div>
              </div>

              {!snapData.items.length ? (
                <div className="gc-empty">
                  <div className="gc-empty-title">暂无快照</div>
                  <span>在做高风险操作前可以一键保存当前工作区。</span>
                </div>
              ) : (
                <div className="gc-list">
                  {snapData.items.map((snap) => (
                    <div key={snap.id} className="gc-list-row" style={{ cursor: "default" }}>
                      <div className="gc-list-row-main">
                        <span className="gc-list-row-title">
                          {snap.name}
                          {snap.undo ? " · 自动" : ""}
                        </span>
                        <span className="gc-list-row-sub gc-mono">
                          {formatTimestamp(snap.timestamp)} · {shortSha(snap.head)}
                        </span>
                      </div>
                      <Button size="sm" onClick={() => handleOpenSnapshot(snap)}>
                        查看
                      </Button>
                      <Button
                        size="sm"
                        destructive
                        icon={<Trash2 strokeWidth={1.75} />}
                        aria-label={`删除快照 ${snap.name}`}
                        onClick={() => setDeleteSnap(snap)}
                      />
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="gc-card">
              <div className="gc-card-header">
                <div>
                  <h2 className="gc-card-title">本地恢复点</h2>
                  <div className="gc-card-subtitle">
                    每次危险操作前自动保存，可随时找回
                  </div>
                </div>
                <span className="gc-pill-tag">{inventory?.points?.length || 0}</span>
              </div>
              {!inventory?.points?.length ? (
                <div className="gc-empty" style={{ padding: "22px 16px" }}>
                  <span>暂无恢复点</span>
                </div>
              ) : (
                <div className="gc-list gc-list-scroll">
                  {inventory.points.map((pt) => {
                    const kind = pointKind(pt.key);
                    return (
                      <div key={pt.key} className="gc-list-row" style={{ cursor: "default" }}>
                        <RotateCcw size={16} aria-hidden="true" />
                        <div className="gc-list-row-main">
                          <span className="gc-list-row-title">{pointKindLabel(kind)}</span>
                          <span className="gc-list-row-sub gc-mono">
                            {shortSha(pt.oid)} · {pt.label}
                          </span>
                        </div>
                        {kind === "tag" ? (
                          <Button
                            size="sm"
                            onClick={() =>
                              openOp("recoverTag", {
                                target: pt.key,
                                hint: `将以恢复点 ${shortSha(pt.oid)} 重建标签。`,
                              })
                            }
                          >
                            找回标签
                          </Button>
                        ) : kind === "stash" ? (
                          <Button
                            size="sm"
                            onClick={() =>
                              requestPreview({
                                kind: "recoverStash",
                                target: pt.key,
                                name: "",
                              })
                            }
                          >
                            找回 Stash
                          </Button>
                        ) : (
                          <Button
                            size="sm"
                            onClick={() =>
                              openOp("recover", {
                                target: pt.oid,
                                hint: `将提交 ${shortSha(pt.oid)} 保存为新的本地分支。`,
                              })
                            }
                          >
                            恢复为分支
                          </Button>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            <section className="gc-card">
              <div className="gc-card-header">
                <div>
                  <h2 className="gc-card-title">操作记录（Reflog）</h2>
                  <div className="gc-card-subtitle">
                    最近 {inventory?.log?.length || 0} 条引用变动
                  </div>
                </div>
              </div>
              {!inventory?.log?.length ? (
                <div className="gc-empty" style={{ padding: "22px 16px" }}>
                  <span>暂无记录</span>
                </div>
              ) : (
                <>
                  <div className="gc-list">
                    {logRows.map((row) => (
                      <div key={row.key} className="gc-list-row" style={{ cursor: "default" }}>
                        <div className="gc-list-row-main">
                          <span className="gc-list-row-title">{row.label}</span>
                          <span className="gc-list-row-sub gc-mono">
                            {row.key} · {shortSha(row.oid)}
                          </span>
                        </div>
                        <Button
                          size="sm"
                          onClick={() =>
                            openOp("create", {
                              target: row.oid,
                              hint: `将从 ${shortSha(row.oid)} 创建新分支。`,
                            })
                          }
                        >
                          建分支
                        </Button>
                      </div>
                    ))}
                  </div>
                  {inventory.log.length > 12 && (
                    <div className="gc-card-padded" style={{ paddingTop: 8 }}>
                      <Button size="sm" onClick={() => setShowAllLog((v) => !v)}>
                        {showAllLog ? "收起" : `展开全部 ${inventory.log.length} 条`}
                      </Button>
                    </div>
                  )}
                </>
              )}
            </section>
          </div>
        </div>
      )}

      {form && (
        <OperationFormModal
          key={`${form.opKey}-${form.preset?.target ?? ""}`}
          opKey={form.opKey}
          preset={form.preset}
          inventory={inventory}
          commits={commits}
          busy={opBusy}
          onClose={() => setForm(null)}
          onSubmit={requestPreview}
        />
      )}

      <Modal
        open={Boolean(opPreview)}
        onOpenChange={(open) => !open && setOpPreview(null)}
        title={opPreview?.title || "确认操作"}
        size="md"
        footer={
          <>
            <Button onClick={() => setOpPreview(null)}>取消</Button>
            <Button variant="filled" loading={opBusy} onClick={applyOperation}>
              确认执行
            </Button>
          </>
        }
      >
        <div className="gc-stack">
          <pre className="gc-code-block">{opPreview?.detail}</pre>
          {opPreview?.recovery && (
            <div className="gc-alert-banner">{opPreview.recovery}</div>
          )}
        </div>
      </Modal>

      <Modal
        open={Boolean(snapView)}
        onOpenChange={(open) => !open && setSnapView(null)}
        title={`快照 · ${snapView?.snap?.name || ""}`}
        size="md"
        footer={
          snapView?.file ? (
            <>
              <Button
                onClick={() =>
                  setSnapView((prev) => (prev ? { ...prev, row: null, file: null } : prev))
                }
              >
                返回列表
              </Button>
              <Button variant="filled" onClick={handleRestoreSnapshotFile}>
                恢复此文件
              </Button>
            </>
          ) : undefined
        }
      >
        {snapView?.file ? (
          <div className="gc-stack">
            <div className="gc-card-subtitle gc-mono">{snapView.row.path}</div>
            <div className="gc-field">
              <span className="gc-field-label">当前工作区内容</span>
              <pre className="gc-code-block">{snapView.file.before ?? "（文件不存在）"}</pre>
            </div>
            <div className="gc-field">
              <span className="gc-field-label">快照内容（恢复后）</span>
              <pre className="gc-code-block">{snapView.file.after ?? "（文件将被删除）"}</pre>
            </div>
          </div>
        ) : (
          <div className="gc-card" style={{ boxShadow: "none" }}>
            <div className="gc-list">
              {(snapView?.rows || []).length === 0 && (
                <div className="gc-empty">快照与当前工作区没有差异。</div>
              )}
              {(snapView?.rows || []).map((row) => (
                <div key={row.path} className="gc-list-row" style={{ cursor: "default" }}>
                  <div className="gc-list-row-main">
                    <span className="gc-list-row-title gc-mono">{row.path}</span>
                    <span className="gc-list-row-sub">
                      {snapshotKindLabel(row.kind)}
                    </span>
                  </div>
                  <Button size="sm" onClick={() => handleCompareSnapshotFile(row)}>
                    对比
                  </Button>
                </div>
              ))}
            </div>
          </div>
        )}
      </Modal>

      <Dialog
        open={Boolean(deleteSnap)}
        onOpenChange={(open) => !open && setDeleteSnap(null)}
        title={`删除快照「${deleteSnap?.name || ""}」？`}
        description="删除后无法恢复该本地快照。"
        actions={
          <>
            <Button onClick={() => setDeleteSnap(null)}>取消</Button>
            <Button destructive onClick={handleDeleteSnapshot}>
              删除
            </Button>
          </>
        }
      />
    </div>
  );
}
