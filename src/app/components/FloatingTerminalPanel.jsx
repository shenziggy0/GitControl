import { useEffect, useRef, useState } from "react";
import { GripHorizontal, Maximize2, Minimize2, Minus, Terminal as TerminalIcon, X } from "lucide-react";
import { TerminalPane } from "./TerminalPane.jsx";

const MIN_W = 360;
const MIN_H = 240;

function defaultRect() {
  if (typeof window === "undefined") {
    return { x: 290, y: 420, w: 680, h: 380 };
  }
  const w = Math.min(680, Math.max(MIN_W, window.innerWidth - 48));
  const h = Math.min(390, Math.max(MIN_H, window.innerHeight - 160));
  const x = Math.max(16, Math.min(290, window.innerWidth - w - 24));
  const y = Math.max(72, window.innerHeight - h - 22);
  return { x, y, w, h };
}

function clampRect(rect) {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const maxW = Math.max(MIN_W, vw - 24);
  const maxH = Math.max(MIN_H, vh - 84);
  const w = Math.max(MIN_W, Math.min(maxW, rect.w));
  const h = Math.max(MIN_H, Math.min(maxH, rect.h));
  const x = Math.max(12, Math.min(vw - w - 12, rect.x));
  const y = Math.max(64, Math.min(vh - h - 12, rect.y));
  return { x, y, w, h };
}

function initialRect() {
  if (typeof window === "undefined") return defaultRect();
  try {
    const saved = JSON.parse(window.localStorage.getItem("gc.terminalRect") || "null");
    if (
      saved &&
      ["x", "y", "w", "h"].every((key) => Number.isFinite(saved[key]))
    ) {
      return clampRect(saved);
    }
  } catch {
    // 忽略损坏的本地记录
  }
  return defaultRect();
}

const RESIZE_HANDLES = [
  { dir: "n", cls: "is-n" },
  { dir: "s", cls: "is-s" },
  { dir: "e", cls: "is-e" },
  { dir: "w", cls: "is-w" },
  { dir: "ne", cls: "is-ne" },
  { dir: "nw", cls: "is-nw" },
  { dir: "se", cls: "is-se" },
  { dir: "sw", cls: "is-sw" },
];

export function FloatingTerminalPanel({
  open,
  onOpenChange,
  project,
  projects,
  theme,
  zIndex = 41,
  onFocus,
}) {
  const [rect, setRect] = useState(initialRect);
  const [maximized, setMaximized] = useState(false);
  // 每个打开过终端的项目保留自己的 TerminalPane/PTY，切换项目再回来仍是同一个 shell
  const [sessionIds, setSessionIds] = useState([]);
  const savedRectRef = useRef(null);
  const gestureRef = useRef(null);

  // Keep inside viewport on window resize
  useEffect(() => {
    const onWinResize = () => {
      setRect((prev) => clampRect(prev));
    };
    window.addEventListener("resize", onWinResize);
    return () => window.removeEventListener("resize", onWinResize);
  }, []);

  // 记住窗口位置和大小（最大化状态不写入）
  useEffect(() => {
    if (maximized) return;
    try {
      window.localStorage.setItem("gc.terminalRect", JSON.stringify(rect));
    } catch {
      // 忽略存储不可用
    }
  }, [rect, maximized]);

  // 面板可见时为当前项目建立/复用一个会话；最小化时保留全部已有会话。
  useEffect(() => {
    if (!open || !project?.id) return;
    setSessionIds((prev) =>
      prev.includes(project.id) ? prev : [...prev, project.id]
    );
  }, [open, project?.id]);

  // 项目从列表移除后结束其终端会话，避免遗留不可见的 PTY
  useEffect(() => {
    if (!Array.isArray(projects)) return;
    const valid = new Set(projects.map((p) => p.id));
    setSessionIds((prev) => {
      const next = prev.filter((id) => valid.has(id));
      return next.length === prev.length ? prev : next;
    });
  }, [projects]);

  const closeSession = () => {
    // 清空列表会卸载所有 TerminalPane，各会话 cleanup 会发送 terminal_close
    setSessionIds([]);
    onOpenChange?.(false);
  };

  const toggleMaximize = () => {
    if (maximized) {
      setMaximized(false);
      if (savedRectRef.current) setRect(clampRect(savedRectRef.current));
    } else {
      savedRectRef.current = rect;
      setMaximized(true);
      setRect({
        x: 16,
        y: 68,
        w: Math.max(MIN_W, window.innerWidth - 32),
        h: Math.max(MIN_H, window.innerHeight - 88),
      });
    }
  };

  const startGesture = (e, gesture) => {
    e.preventDefault();
    gestureRef.current = gesture;
    document.body.style.userSelect = "none";

    const handleMove = (ev) => {
      const g = gestureRef.current;
      if (!g) return;
      const dx = ev.clientX - g.startX;
      const dy = ev.clientY - g.startY;
      const o = g.origin;

      if (g.type === "move") {
        setRect(clampRect({ ...o, x: o.x + dx, y: o.y + dy }));
        return;
      }

      let { x, y, w, h } = o;
      const dir = g.dir;

      if (dir.includes("e")) {
        w = Math.max(MIN_W, Math.min(window.innerWidth - x - 12, o.w + dx));
      }
      if (dir.includes("s")) {
        h = Math.max(MIN_H, Math.min(window.innerHeight - y - 12, o.h + dy));
      }
      if (dir.includes("w")) {
        const nextW = Math.max(MIN_W, Math.min(o.x + o.w - 12, o.w - dx));
        x = o.x + (o.w - nextW);
        w = nextW;
      }
      if (dir.includes("n")) {
        const nextH = Math.max(MIN_H, Math.min(o.y + o.h - 64, o.h - dy));
        y = o.y + (o.h - nextH);
        h = nextH;
      }

      setRect({ x, y, w, h });
    };

    const handleUp = () => {
      gestureRef.current = null;
      document.body.style.userSelect = "";
      window.removeEventListener("pointermove", handleMove);
      window.removeEventListener("pointerup", handleUp);
      window.removeEventListener("pointercancel", handleUp);
    };

    window.addEventListener("pointermove", handleMove);
    window.addEventListener("pointerup", handleUp);
    window.addEventListener("pointercancel", handleUp);
  };

  const onHeaderPointerDown = (e) => {
    if (e.target.closest("button")) return;
    onFocus?.();
    if (maximized) return;
    startGesture(e, {
      type: "move",
      startX: e.clientX,
      startY: e.clientY,
      origin: rect,
    });
  };

  const onResizePointerDown = (dir) => (e) => {
    e.stopPropagation();
    onFocus?.();
    if (maximized) setMaximized(false);
    startGesture(e, {
      type: "resize",
      dir,
      startX: e.clientX,
      startY: e.clientY,
      origin: rect,
    });
  };

  if (!open && sessionIds.length === 0) return null;

  return (
    <aside
      className={`gc-floating-term ${open ? "" : "is-minimized"}`}
      role="dialog"
      aria-modal="false"
      aria-label="悬浮项目终端"
      onPointerDown={() => onFocus?.()}
      style={{
        left: `${rect.x}px`,
        top: `${rect.y}px`,
        width: `${rect.w}px`,
        height: `${rect.h}px`,
        zIndex,
      }}
    >
      {/* 8-direction resize handles */}
      {RESIZE_HANDLES.map((h) => (
        <div
          key={h.dir}
          className={`gc-resize-handle ${h.cls}`}
          onPointerDown={onResizePointerDown(h.dir)}
          aria-hidden="true"
        />
      ))}

      <header
        className="gc-floating-ai-header"
        onDoubleClick={toggleMaximize}
        onPointerDown={onHeaderPointerDown}
      >
        <div className="gc-floating-ai-title">
          <GripHorizontal size={14} className="gc-drag-grip" aria-hidden="true" />
          <TerminalIcon size={15} aria-hidden="true" />
          <div style={{ minWidth: 0 }}>
            <strong>项目终端 · {project?.name || "未选择"}</strong>
            <span className="gc-mono">{project?.path || "请先选择仓库"}</span>
          </div>
        </div>
        <div className="gc-floating-ai-head-actions">
          <button
            type="button"
            className="gc-icon-ghost"
            aria-label={maximized ? "还原终端窗口" : "最大化终端窗口"}
            onClick={toggleMaximize}
          >
            {maximized ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
          </button>
          <button
            type="button"
            className="gc-icon-ghost"
            aria-label="最小化终端窗口"
            onClick={() => onOpenChange(false)}
          >
            <Minus size={15} />
          </button>
          <button
            type="button"
            className="gc-icon-ghost"
            aria-label="关闭终端窗口"
            onClick={closeSession}
          >
            <X size={15} />
          </button>
        </div>
      </header>

      <div className="gc-floating-term-body">
        {sessionIds.map((projectId) => (
          <div
            key={projectId}
            className="gc-term-session"
            style={{ display: project?.id === projectId ? "flex" : "none" }}
          >
            <TerminalPane
              projectId={projectId}
              mode="project"
              theme={theme}
              fill
            />
          </div>
        ))}
        {sessionIds.length === 0 && (
          <div className="gc-empty">
            {project ? "正在打开终端…" : "请先选择一个仓库"}
          </div>
        )}
      </div>

      {/* Subtle corner resize indicator */}
      <div className="gc-resize-corner-mark" aria-hidden="true" />
    </aside>
  );
}
