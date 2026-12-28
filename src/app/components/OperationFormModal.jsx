import { useMemo, useState } from "react";
import { Button, Input, Modal, Select } from "glisse";
import { shortSha } from "../utils/format.js";

/**
 * 与后端 operations::Kind (camelCase) 一一对应。
 * target / name 的语义严格对齐 src-tauri/src/operations/plan.rs：
 *  - create/tag：target 为可选提交 SHA，name 为新名称
 *  - switch/rename/delete/addTree：target 为本地分支名
 *  - fetch：target 为远端名
 *  - merge/rebase：target 为完整引用 refs/heads/x 或 refs/remotes/x
 *  - pick：target 为完整提交 SHA
 *  - deleteTag：target 为标签名
 *  - recover / recoverTag：target 由恢复点预置，name 为新名称
 */
export const OPERATIONS = {
  create: {
    label: "新建分支",
    desc: "从当前 HEAD 或指定提交创建本地分支",
    target: { type: "commit", label: "起点提交（默认当前 HEAD）", optional: true },
    name: { label: "新分支名称", placeholder: "例如 feat/new-idea" },
  },
  switch: {
    label: "切换分支",
    desc: "检出另一个本地分支",
    target: { type: "branch", label: "目标分支", excludeCurrent: true },
  },
  rename: {
    label: "重命名分支",
    desc: "仅修改本地分支名",
    target: { type: "branch", label: "要重命名的分支" },
    name: { label: "新名称", placeholder: "新的分支名" },
  },
  delete: {
    label: "删除分支",
    desc: "仅删除已合入当前分支的本地分支",
    target: { type: "branch", label: "要删除的分支", excludeCurrent: true },
    destructive: true,
  },
  fetch: {
    label: "获取远端",
    desc: "更新远端跟踪分支，不改动工作区",
    target: { type: "remote", label: "远端" },
  },
  pull: {
    label: "安全拉取",
    desc: "仅快进拉取当前分支上游",
  },
  merge: {
    label: "合并分支",
    desc: "把其他分支合入当前分支",
    target: { type: "ref", label: "要合入的分支" },
  },
  rebase: {
    label: "变基当前分支",
    desc: "以所选分支为基底重放本地提交",
    target: { type: "ref", label: "变基到" },
    destructive: true,
  },
  undo: {
    label: "软撤销上次提交",
    desc: "保留改动，仅回退提交指针",
    destructive: true,
  },
  pick: {
    label: "拣选提交",
    desc: "把某次提交的改动应用到当前分支",
    target: { type: "commit", label: "要拣选的提交" },
  },
  saveStash: {
    label: "储藏改动",
    desc: "含未跟踪文件，保存到 Stash",
    name: { label: "备注（可选）", placeholder: "例如 暂存样式调整", optional: true },
  },
  applyStash: { label: "应用 Stash", desc: "恢复内容并保留原记录" },
  dropStash: { label: "删除 Stash", desc: "从列表移除该记录", destructive: true },
  recoverStash: { label: "找回 Stash", desc: "从恢复点重新应用" },
  tag: {
    label: "创建标签",
    desc: "给当前或指定提交打本地标签",
    target: { type: "commit", label: "标记提交（默认当前 HEAD）", optional: true },
    name: { label: "标签名称", placeholder: "例如 v1.2.0" },
  },
  deleteTag: {
    label: "删除标签",
    desc: "仅删除本地标签",
    target: { type: "tag", label: "要删除的标签" },
    destructive: true,
  },
  recoverTag: {
    label: "找回标签",
    desc: "从恢复点重建标签",
    name: { label: "标签名称", placeholder: "重新创建的标签名" },
  },
  recover: {
    label: "恢复为分支",
    desc: "把恢复点提交保存为新分支",
    name: { label: "新分支名称", placeholder: "例如 recovered/old-work" },
  },
  addTree: {
    label: "新建工作树",
    desc: "在仓库同级目录检出另一个分支",
    target: { type: "branch", label: "检出分支", excludeCurrent: true },
    name: { label: "目录名称", placeholder: "同级目录名，不含路径" },
  },
  removeTree: {
    label: "移除工作树",
    desc: "删除关联工作树目录",
    destructive: true,
  },
};

function buildItems(field, inventory, commits) {
  const repo = inventory?.repo || {};
  switch (field.type) {
    case "branch":
      return (repo.local || [])
        .filter((b) => !(field.excludeCurrent && b.name === repo.branch))
        .map((b) => ({ value: b.name, label: b.name }));
    case "remote":
      return (repo.remotes || []).map((r) => ({ value: r, label: r }));
    case "ref": {
      const locals = (repo.local || [])
        .filter((b) => b.name !== repo.branch)
        .map((b) => ({ value: `refs/heads/${b.name}`, label: `本地 · ${b.name}` }));
      const remotes = (repo.tracking || [])
        .filter((b) => !b.name.endsWith("/HEAD"))
        .map((b) => ({ value: `refs/remotes/${b.name}`, label: `远端 · ${b.name}` }));
      return [...locals, ...remotes];
    }
    case "tag":
      return (repo.tags || []).map((t) => ({ value: t.name, label: t.name }));
    case "commit": {
      const rows = (commits || []).map((c) => ({
        value: c.sha,
        label: `${shortSha(c.sha)} · ${c.subject.slice(0, 32)}`,
      }));
      return field.optional ? [{ value: "", label: "当前 HEAD" }, ...rows] : rows;
    }
    default:
      return [];
  }
}

export function OperationFormModal({
  opKey,
  preset,
  inventory,
  commits,
  busy,
  onClose,
  onSubmit,
}) {
  const config = OPERATIONS[opKey];
  const targetItems = useMemo(
    () => (config?.target ? buildItems(config.target, inventory, commits) : []),
    [config, inventory, commits]
  );

  const [target, setTarget] = useState(
    preset?.target ?? targetItems[0]?.value ?? ""
  );
  const [name, setName] = useState(preset?.name ?? "");

  if (!config) return null;

  const needsTarget = Boolean(config.target) && !config.target.optional;
  const needsName = Boolean(config.name) && !config.name.optional;
  const ready =
    (!needsTarget || target) && (!needsName || name.trim().length > 0);

  return (
    <Modal
      open
      onOpenChange={(next) => !next && onClose()}
      title={config.label}
      size="md"
      footer={
        <>
          <Button onClick={onClose}>取消</Button>
          <Button
            variant="filled"
            destructive={Boolean(config.destructive)}
            disabled={!ready}
            loading={busy}
            onClick={() =>
              onSubmit({
                kind: opKey,
                target: (preset?.target ?? target ?? "").trim(),
                name: name.trim(),
              })
            }
          >
            生成预览
          </Button>
        </>
      }
    >
      <div className="gc-stack">
        <div className="gc-card-subtitle">{config.desc}</div>

        {config.target && preset?.target === undefined && (
          <div className="gc-field">
            <span className="gc-field-label">{config.target.label}</span>
            {targetItems.length === 0 ? (
              <div className="gc-alert-banner">当前没有可选项。</div>
            ) : (
              <Select
                aria-label={config.target.label}
                items={targetItems}
                value={target}
                onValueChange={setTarget}
              />
            )}
          </div>
        )}

        {config.name && (
          <div className="gc-field">
            <span className="gc-field-label">{config.name.label}</span>
            <Input
              aria-label={config.name.label}
              placeholder={config.name.placeholder}
              value={name}
              onValueChange={setName}
            />
          </div>
        )}

        {preset?.hint && <div className="gc-card-subtitle">{preset.hint}</div>}
      </div>
    </Modal>
  );
}
