import { useEffect, useState } from "react";
import { Button, Checkbox, Modal, Spinner } from "glisse";
import { FolderSearch } from "lucide-react";

export function DiscoverModal({
  open,
  onOpenChange,
  scan,
  loading,
  submitting,
  onRescan,
  onRegister,
}) {
  const [selected, setSelected] = useState([]);

  // 勾选索引只属于一次扫描：打开弹窗、重新扫描（loading 或 token 变化）、
  // 关闭后登记成功都必须清空，否则旧索引会被送到新扫描或已登记项目上。
  useEffect(() => {
    setSelected([]);
  }, [open, loading, scan?.token]);

  const toggleIndex = (idx, checked) => {
    setSelected((prev) =>
      checked ? [...new Set([...prev, idx])] : prev.filter((x) => x !== idx)
    );
  };

  return (
    <Modal
      open={open}
      onOpenChange={(next) => {
        if (!next) setSelected([]);
        onOpenChange(next);
      }}
      title="发现本机仓库"
      size="md"
      footer={
        <>
          <Button
            onClick={() => {
              setSelected([]);
              onOpenChange(false);
            }}
          >
            关闭
          </Button>
          <Button onClick={onRescan} loading={loading}>
            重新扫描
          </Button>
          <Button
            variant="filled"
            disabled={selected.length === 0 || !scan}
            loading={submitting}
            onClick={() => onRegister(scan.token, selected)}
          >
            登记已选 ({selected.length})
          </Button>
        </>
      }
    >
      <div className="gc-stack">
        {loading ? (
          <div className="gc-empty">
            <Spinner aria-label="正在扫描目录" />
            <div className="gc-empty-title">正在只读扫描开发目录…</div>
          </div>
        ) : !scan ? (
          <div className="gc-empty">
            <FolderSearch size={28} strokeWidth={1.6} aria-hidden="true" />
            <div className="gc-empty-title">尚未选择扫描目录</div>
            <Button variant="filled" onClick={onRescan}>
              选择开发目录
            </Button>
          </div>
        ) : (
          <>
            <div className="gc-card-subtitle">
              根目录：<span className="gc-mono">{scan.root}</span> · 跳过 {scan.skipped} 项
              {scan.unreadable > 0 ? ` · 不可读 ${scan.unreadable} 项` : ""}
              {scan.limited ? " · 已达扫描上限" : ""}
            </div>
            <div className="gc-card" style={{ boxShadow: "none" }}>
              <div className="gc-list">
                {scan.items.map((item, idx) => (
                  <label
                    key={`${item.relative}-${idx}`}
                    className="gc-list-row"
                    style={{ cursor: item.selectable ? "pointer" : "default" }}
                  >
                    <Checkbox
                      disabled={!item.selectable}
                      checked={selected.includes(idx)}
                      onCheckedChange={(checked) => toggleIndex(idx, Boolean(checked))}
                    />
                    <div className="gc-list-row-main">
                      <span className="gc-list-row-title gc-mono">{item.relative}</span>
                      <span className="gc-list-row-sub">
                        {item.kind}
                        {item.registered ? " · 已登记" : ""}
                      </span>
                    </div>
                  </label>
                ))}
              </div>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
