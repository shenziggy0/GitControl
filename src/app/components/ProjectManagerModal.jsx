import { useEffect, useMemo, useState } from "react";
import { Button, Input, Modal, Select } from "glisse";
import { Star } from "lucide-react";
import { projectMeta } from "../utils/projects.js";

function ProjectMetaRow({ project, settings, onUpdateProjectMeta, onToast }) {
  const meta = projectMeta(settings, project.id);
  const [group, setGroup] = useState(meta.group || "");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setGroup(meta.group || "");
  }, [meta.group, project.id]);

  const togglePinned = async () => {
    if (saving) return;
    setSaving(true);
    try {
      const next = await onUpdateProjectMeta(project.id, {
        pinned: !meta.pinned,
      });
      if (next) {
        onToast?.(meta.pinned ? "已取消置顶" : "已置顶项目", "success");
      }
    } finally {
      setSaving(false);
    }
  };

  const saveGroup = async () => {
    if (saving) return;
    setSaving(true);
    try {
      const next = await onUpdateProjectMeta(project.id, {
        group: group.trim(),
      });
      if (next) {
        onToast?.(
          group.trim() ? `已保存分组：${group.trim()}` : "已移到未分组",
          "success"
        );
      }
    } finally {
      setSaving(false);
    }
  };

  const dirty = group.trim() !== (meta.group || "");

  return (
    <div
      className="gc-list-row"
      style={{ cursor: "default", flexWrap: "wrap", rowGap: 8 }}
    >
      <button
        type="button"
        className="gc-icon-ghost"
        aria-label={meta.pinned ? `取消置顶 ${project.name}` : `置顶 ${project.name}`}
        title={meta.pinned ? "取消置顶" : "置顶"}
        onClick={togglePinned}
        disabled={saving}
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
      <div className="gc-row-actions">
        <Input
          aria-label={`${project.name} 的分组`}
          placeholder="分组名称（留空为未分组）"
          list="gc-project-group-options"
          value={group}
          onValueChange={setGroup}
          style={{ width: 170 }}
        />
        <Button size="sm" disabled={!dirty} loading={saving} onClick={saveGroup}>
          保存分组
        </Button>
      </div>
    </div>
  );
}

export function ProjectManagerModal({
  open,
  onOpenChange,
  projects,
  settings,
  onUpdateProjectMeta,
  onRenameGroup,
  onToast,
}) {
  const [renameFrom, setRenameFrom] = useState("__choose__");
  const [renameTo, setRenameTo] = useState("");
  const [renaming, setRenaming] = useState(false);

  const groups = useMemo(() => {
    const names = new Set();
    for (const project of projects || []) {
      const { group } = projectMeta(settings, project.id);
      if (group) names.add(group);
    }
    return [...names].sort((a, b) => a.localeCompare(b, "zh-CN"));
  }, [projects, settings]);

  useEffect(() => {
    if (!open) {
      setRenameFrom("__choose__");
      setRenameTo("");
      setRenaming(false);
    }
  }, [open]);

  const renameGroup = async () => {
    const target = renameTo.trim();
    if (
      renameFrom === "__choose__" ||
      !target ||
      target === renameFrom ||
      renaming
    ) {
      return;
    }
    setRenaming(true);
    try {
      const next = await onRenameGroup?.(renameFrom, target);
      if (next) {
        onToast?.(`已将分组「${renameFrom}」重命名为「${target}」`, "success");
        setRenameFrom("__choose__");
        setRenameTo("");
      }
    } finally {
      setRenaming(false);
    }
  };

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title="管理仓库"
      size="md"
      footer={<Button onClick={() => onOpenChange(false)}>关闭</Button>}
    >
      <div className="gc-stack">
        <datalist id="gc-project-group-options">
          {groups.map((name) => (
            <option key={name} value={name} />
          ))}
        </datalist>
        <div className="gc-card-subtitle">
          置顶项目会排在列表前面；分组用于侧栏、总览筛选和开发报告。分组名最长 40 个字符，「置顶」为保留名称。
        </div>
        {groups.length > 0 && (
          <section className="gc-card gc-card-padded">
            <h2 className="gc-card-title">重命名分组</h2>
            <div className="gc-row-actions" style={{ marginTop: 8 }}>
              <Select
                aria-label="要重命名的分组"
                items={[
                  { value: "__choose__", label: "选择分组" },
                  ...groups.map((name) => ({ value: name, label: name })),
                ]}
                value={renameFrom}
                onValueChange={setRenameFrom}
              />
              <Input
                aria-label="新的分组名称"
                placeholder="新的分组名称"
                value={renameTo}
                onValueChange={setRenameTo}
                style={{ width: 170 }}
              />
              <Button
                size="sm"
                loading={renaming}
                disabled={
                  renameFrom === "__choose__" ||
                  !renameTo.trim() ||
                  renameTo.trim() === renameFrom
                }
                onClick={renameGroup}
              >
                重命名
              </Button>
            </div>
          </section>
        )}
        <div className="gc-card" style={{ boxShadow: "none" }}>
          <div className="gc-list gc-list-scroll">
            {(projects || []).map((project) => (
              <ProjectMetaRow
                key={project.id}
                project={project}
                settings={settings}
                onUpdateProjectMeta={onUpdateProjectMeta}
                onToast={onToast}
              />
            ))}
            {(projects || []).length === 0 && (
              <div className="gc-empty">尚未登记项目。</div>
            )}
          </div>
        </div>
      </div>
    </Modal>
  );
}
