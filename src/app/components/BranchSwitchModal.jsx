import { useEffect, useMemo, useState } from "react";
import { Button, Modal, SearchField } from "glisse";
import { GitBranch } from "lucide-react";
import { call } from "../api/client.js";
import { shortSha } from "../utils/format.js";

/**
 * 快速切换本地分支。
 * 走与操作面板相同的「预览 -> 一次性令牌执行」流程；
 * 工作区不干净时先引导保存 Stash（含未跟踪文件），再切换。
 */
export function BranchSwitchModal({
  open,
  onOpenChange,
  project,
  status,
  onRefresh,
  onToast,
}) {
  const [stage, setStage] = useState("list"); // list | dirty | confirm
  const [target, setTarget] = useState(null);
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState("");

  const branches = status?.local || [];
  const current = status?.branch || null;
  const files = status?.files || [];
  const dirty = files.length > 0;
  const conflict = files.some((f) => f.group === "conflict");
  const inProgress = Boolean(status?.operation_in_progress);

  // 当前分支与 main/master 置顶，其余按名称排序；大仓库里主干分支不会再被滚动埋住
  const sortedBranches = useMemo(() => {
    const rank = (b) =>
      b.name === current ? 0 : b.name === "main" || b.name === "master" ? 1 : 2;
    return [...branches].sort(
      (a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name)
    );
  }, [branches, current]);

  const filteredBranches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return sortedBranches;
    return sortedBranches.filter((b) =>
      `${b.name} ${b.upstream || ""}`.toLowerCase().includes(q)
    );
  }, [sortedBranches, query]);

  useEffect(() => {
    if (open) {
      setStage("list");
      setTarget(null);
      setPreview(null);
      setBusy(false);
      setQuery("");
    }
  }, [open]);

  const backToList = () => {
    if (busy) return;
    setStage("list");
    setTarget(null);
    setPreview(null);
  };

  const previewSwitch = async (branch) => {
    setBusy(true);
    try {
      const next = await call("operation_preview", {
        projectId: project.id,
        request: { kind: "switch", target: branch, name: "" },
      });
      setPreview(next);
      setStage("confirm");
    } catch (err) {
      onToast?.(String(err), "error");
      setTarget(null);
    } finally {
      setBusy(false);
    }
  };

  const chooseBranch = async (branch) => {
    if (!project || busy || branch === current) return;
    if (inProgress) {
      onToast?.(
        "仓库有未完成的 Git 操作，请先在项目终端完成或中止后再切换分支。",
        "error"
      );
      return;
    }
    if (conflict) {
      onToast?.("存在未解决的冲突，请先在项目终端解决后再切换分支。", "error");
      return;
    }
    setTarget(branch);
    if (dirty) {
      setStage("dirty");
      return;
    }
    await previewSwitch(branch);
  };

  const stashAndSwitch = async () => {
    if (!project || !target || busy) return;
    setBusy(true);
    try {
      const stash = await call("operation_preview", {
        projectId: project.id,
        request: {
          kind: "saveStash",
          target: "",
          name: `切换到 ${target} 前自动暂存`,
        },
      });
      await call("operation_apply", {
        projectId: project.id,
        token: stash.token,
      });
      const next = await call("operation_preview", {
        projectId: project.id,
        request: { kind: "switch", target, name: "" },
      });
      setPreview(next);
      setStage("confirm");
      await onRefresh?.();
    } catch (err) {
      onToast?.(String(err), "error");
      await onRefresh?.();
      setStage("list");
      setTarget(null);
    } finally {
      setBusy(false);
    }
  };

  const confirmSwitch = async () => {
    if (!preview || busy) return;
    setBusy(true);
    try {
      await call("operation_apply", {
        projectId: project.id,
        token: preview.token,
      });
      onToast?.(`已切换到 ${target}`, "success");
      setStage("list");
      onOpenChange?.(false);
      await onRefresh?.();
    } catch (err) {
      onToast?.(String(err), "error");
      await onRefresh?.();
    } finally {
      setBusy(false);
    }
  };

  const handleOpenChange = (next) => {
    if (!next && busy) return;
    onOpenChange?.(next);
  };

  const footer =
    stage === "confirm" ? (
      <>
        <Button onClick={backToList} disabled={busy}>
          返回
        </Button>
        <Button variant="filled" loading={busy} onClick={confirmSwitch}>
          确认切换
        </Button>
      </>
    ) : stage === "dirty" ? (
      <>
        <Button onClick={backToList} disabled={busy}>
          取消
        </Button>
        <Button variant="filled" loading={busy} onClick={stashAndSwitch}>
          先 Stash 并切换
        </Button>
      </>
    ) : (
      <Button onClick={() => handleOpenChange(false)}>关闭</Button>
    );

  return (
    <Modal
      open={open}
      onOpenChange={handleOpenChange}
      title="切换分支"
      size="md"
      footer={footer}
    >
      {stage === "list" && (
        <div className="gc-stack">
          <div className="gc-card-subtitle">
            当前分支：
            <strong>{current || "分离 HEAD"}</strong>
            {inProgress
              ? " · 有未完成的 Git 操作"
              : dirty
              ? ` · ${files.length} 个未提交改动`
              : " · 工作区干净"}
          </div>

          {inProgress && (
            <div className="gc-alert-banner">
              仓库有未完成的 Git 操作，请先在项目终端完成或中止后再切换分支。
            </div>
          )}
          {conflict && (
            <div className="gc-alert-banner error">
              存在未解决的冲突，请先在项目终端解决后再切换分支。
            </div>
          )}

          {branches.length === 0 ? (
            <div className="gc-empty">没有可切换的本地分支。</div>
          ) : (
            <>
              {branches.length > 5 && (
                <SearchField
                  aria-label="筛选本地分支"
                  placeholder={`筛选 ${branches.length} 个本地分支…`}
                  value={query}
                  onValueChange={setQuery}
                />
              )}
              <div className="gc-card-subtitle">
                共 {branches.length} 个本地分支
                {query ? `，匹配 ${filteredBranches.length} 个` : ""}
                ；仅显示本地分支
              </div>
              {filteredBranches.length === 0 ? (
                <div className="gc-empty">没有匹配的分支。</div>
              ) : (
                <div className="gc-list gc-list-scroll gc-branch-list">
                  {filteredBranches.map((b) => {
                    const isCurrent = b.name === current;
                    const isDefault = b.name === "main" || b.name === "master";
                    return (
                      <button
                        key={b.name}
                        type="button"
                        className={`gc-list-row gc-branch-row ${
                          isCurrent ? "is-active" : ""
                        }`}
                        disabled={isCurrent || busy || inProgress || conflict}
                        onClick={() => chooseBranch(b.name)}
                      >
                        <GitBranch size={16} strokeWidth={1.75} aria-hidden="true" />
                        <div className="gc-list-row-main">
                          <span className="gc-list-row-title">{b.name}</span>
                          <span className="gc-list-row-sub gc-mono">
                            {shortSha(b.oid)}
                            {b.upstream ? ` · ${b.upstream}` : " · 无上游"}
                          </span>
                        </div>
                        {isDefault && !isCurrent && (
                          <span className="gc-pill-tag">主干</span>
                        )}
                        {isCurrent && <span className="gc-pill-tag blue">当前</span>}
                      </button>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </div>
      )}

      {stage === "dirty" && (
        <div className="gc-stack">
          <div className="gc-card-subtitle">
            要切换到 <strong>{target}</strong>，需要先保存当前工作区。
          </div>
          <div className="gc-alert-banner">
            当前有 {files.length} 个未提交文件（暂存、未暂存与未跟踪）。将先创建一条
            Stash 保存它们，再切换到目标分支；之后可在「操作 → 储藏栈」中应用回来。
          </div>
          <pre className="gc-code-block">
            {`stash push --include-untracked -m "切换到 ${target} 前自动暂存"\nswitch --no-guess --no-overwrite-ignore -- ${target}`}
          </pre>
        </div>
      )}

      {stage === "confirm" && preview && (
        <div className="gc-stack">
          <pre className="gc-code-block">
            {[preview.title, preview.detail].filter(Boolean).join("\n\n")}
          </pre>
          {preview.recovery && (
            <div className="gc-alert-banner">{preview.recovery}</div>
          )}
        </div>
      )}
    </Modal>
  );
}
