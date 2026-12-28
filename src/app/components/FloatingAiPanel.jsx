import { useEffect, useRef, useState } from "react";
import { Button, Modal, Select, Spinner } from "glisse";
import { Bot, Download, GripHorizontal, LogIn, Minus, Send, Square, Terminal as TerminalIcon, X } from "lucide-react";
import { call, callWithChannel } from "../api/client.js";
import { renderMarkdown, shortSha } from "../utils/format.js";
import { AgentTerminalModal } from "./AgentTerminalModal.jsx";

function clampOffset(offset) {
  const maxShiftX = Math.max(0, window.innerWidth - 420);
  const maxShiftY = Math.max(0, window.innerHeight - 240);
  return {
    x: Math.max(-maxShiftX, Math.min(0, offset.x)),
    y: Math.max(-maxShiftY, Math.min(0, offset.y)),
  };
}

function initialOffset() {
  if (typeof window === "undefined") return { x: 0, y: 0 };
  try {
    const saved = JSON.parse(window.localStorage.getItem("gc.aiOffset") || "null");
    if (saved && Number.isFinite(saved.x) && Number.isFinite(saved.y)) {
      return clampOffset(saved);
    }
  } catch {
    // 忽略损坏的本地记录
  }
  return { x: 0, y: 0 };
}

function clampAiSize(size) {
  const maxW = Math.max(240, window.innerWidth - 24);
  const maxH = Math.max(280, window.innerHeight - 96);
  const minW = Math.min(320, maxW);
  const minH = Math.min(360, maxH);
  return {
    w: Math.max(minW, Math.min(maxW, size.w)),
    h: Math.max(minH, Math.min(maxH, size.h)),
  };
}

function initialSize() {
  if (typeof window === "undefined") return null;
  try {
    const saved = JSON.parse(window.localStorage.getItem("gc.aiSize") || "null");
    if (saved && Number.isFinite(saved.w) && Number.isFinite(saved.h)) {
      return clampAiSize(saved);
    }
  } catch {
    // 忽略损坏的本地记录
  }
  return null;
}

function readAiHistory(projectId) {
  if (!projectId) return [];
  try {
    const map = JSON.parse(window.localStorage.getItem("gc.aiHistory") || "{}");
    return Array.isArray(map[projectId]) ? map[projectId] : [];
  } catch {
    return [];
  }
}

function writeAiHistory(projectId, messages) {
  if (!projectId) return false;
  try {
    const map = JSON.parse(window.localStorage.getItem("gc.aiHistory") || "{}");
    map[projectId] = messages.slice(-40);
    const keys = Object.keys(map);
    if (keys.length > 24) {
      for (const key of keys.slice(0, keys.length - 24)) delete map[key];
    }
    window.localStorage.setItem("gc.aiHistory", JSON.stringify(map));
    return true;
  } catch {
    return false;
  }
}

export function FloatingAiPanel({
  open,
  onOpenChange,
  project,
  status,
  theme,
  reference,
  onClearReference,
  onToast,
  zIndex = 42,
  onFocus,
  task,
  onTaskHandled,
}) {
  const [choices, setChoices] = useState({ options: [], selected: null });
  const [question, setQuestion] = useState("");
  const [preview, setPreview] = useState(null);
  const [preparing, setPreparing] = useState(false);
  const [sending, setSending] = useState(false);
  const [activeRequestId, setActiveRequestId] = useState(null);
  const [messages, setMessages] = useState([]);
  const [lastMaterial, setLastMaterial] = useState(null);
  const [lastDisplayText, setLastDisplayText] = useState(null);
  const [agentTerm, setAgentTerm] = useState(null); // "login" | "agent" | null
  const lastTaskRef = useRef(null);
  const pendingTaskRef = useRef(null);

  const selectedAgent = (choices.options || []).find(
    (opt) => opt.kind === choices.selected
  );
  const terminalOnly = Boolean(selectedAgent && !selectedAgent.questions);

  // Draggable offset relative to default bottom-right anchor
  const [offset, setOffset] = useState(initialOffset);
  const [size, setSize] = useState(initialSize);
  const dragRef = useRef(null);
  const resizeRef = useRef(null);
  const skipHistorySaveRef = useRef(false);
  const historyProjectRef = useRef(null);
  const historyWarnedRef = useRef(false);
  const scrollBodyRef = useRef(null);

  useEffect(() => {
    try {
      window.localStorage.setItem("gc.aiOffset", JSON.stringify(offset));
    } catch {
      // 忽略存储不可用
    }
  }, [offset]);

  useEffect(() => {
    if (!size) return;
    try {
      window.localStorage.setItem("gc.aiSize", JSON.stringify(size));
    } catch {
      // 忽略存储不可用
    }
  }, [size]);

  useEffect(() => {
    const onResize = () => {
      setOffset((prev) => clampOffset(prev));
      setSize((prev) => (prev ? clampAiSize(prev) : prev));
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  useEffect(() => {
    if (!open) return;
    call("agent_list")
      .then((res) => setChoices(res || { options: [], selected: null }))
      .catch(() => {});
  }, [open]);

  // 切换项目后载入该项目自己的最近对话；上一项目的进行中预览和输入框状态清空
  useEffect(() => {
    const stored = readAiHistory(project?.id);
    skipHistorySaveRef.current = true;
    historyProjectRef.current = project?.id || null;
    historyWarnedRef.current = false;
    pendingTaskRef.current = null;
    setMessages(stored);
    setQuestion("");
    setPreview(null);
    setLastMaterial(null);
    setLastDisplayText(null);
    setActiveRequestId(null);
    setSending(false);
    setAgentTerm(null);
  }, [project?.id]);

  // 将当前项目的问答记录写入 localStorage（防抖，切换项目时交给上面的 effect 处理）
  useEffect(() => {
    if (!project?.id) return undefined;
    if (skipHistorySaveRef.current) {
      skipHistorySaveRef.current = false;
      return undefined;
    }
    if (historyProjectRef.current !== project.id) return undefined;
    const timer = setTimeout(() => {
      const saved = writeAiHistory(project.id, messages);
      if (!saved && !historyWarnedRef.current) {
        historyWarnedRef.current = true;
        onToast?.(
          "AI 对话本地保存失败：本地存储不可用或空间不足，请及时导出。",
          "error"
        );
      }
    }, 250);
    return () => clearTimeout(timer);
  }, [messages, project?.id]);

  useEffect(() => {
    if (scrollBodyRef.current) {
      scrollBodyRef.current.scrollTop = scrollBodyRef.current.scrollHeight;
    }
  }, [messages, sending]);

  const onHeaderPointerDown = (e) => {
    if (e.target.closest("button, select, input, textarea")) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      originX: offset.x,
      originY: offset.y,
    };
  };

  const onHeaderPointerMove = (e) => {
    if (!dragRef.current) return;
    const dx = e.clientX - dragRef.current.startX;
    const dy = e.clientY - dragRef.current.startY;
    const maxShiftX = Math.max(0, window.innerWidth - 420);
    const maxShiftY = Math.max(0, window.innerHeight - 240);
    setOffset({
      x: Math.max(-maxShiftX, Math.min(0, dragRef.current.originX + dx)),
      y: Math.max(-maxShiftY, Math.min(0, dragRef.current.originY + dy)),
    });
  };

  const onHeaderPointerUp = () => {
    dragRef.current = null;
  };

  const beginResize = (mode) => (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const panel = event.currentTarget.closest(".gc-floating-ai");
    const rect = panel.getBoundingClientRect();
    resizeRef.current = {
      mode,
      startX: event.clientX,
      startY: event.clientY,
      startW: rect.width,
      startH: rect.height,
    };
    event.currentTarget.setPointerCapture?.(event.pointerId);
  };

  const onResizePointerMove = (event) => {
    const state = resizeRef.current;
    if (!state) return;
    const dx = event.clientX - state.startX;
    const dy = event.clientY - state.startY;
    setSize(
      clampAiSize({
        w: state.mode === "width" ? state.startW - dx : state.startW,
        h: state.mode === "height" ? state.startH - dy : state.startH,
      })
    );
  };

  const endResize = (event) => {
    if (!resizeRef.current) return;
    resizeRef.current = null;
    try {
      event.currentTarget.releasePointerCapture?.(event.pointerId);
    } catch {
      // 指针已释放
    }
  };

  const handleResizeKeyDown = (mode) => (event) => {
    const step = 20;
    let delta = 0;
    if (mode === "width") {
      if (event.key === "ArrowLeft") delta = step;
      else if (event.key === "ArrowRight") delta = -step;
      else return;
    } else if (mode === "height") {
      if (event.key === "ArrowUp") delta = step;
      else if (event.key === "ArrowDown") delta = -step;
      else return;
    } else {
      return;
    }
    event.preventDefault();
    const panel = event.currentTarget.closest(".gc-floating-ai");
    const rect = panel.getBoundingClientRect();
    setSize(
      clampAiSize({
        w: rect.width + (mode === "width" ? delta : 0),
        h: rect.height + (mode === "height" ? delta : 0),
      })
    );
  };

  const handleExportConversation = async () => {
    if (!project || messages.length === 0) return;
    const body = [
      `# AI 问答记录 · ${project.name}`,
      "",
      ...messages.map(
        (message) =>
          `## ${message.role === "user" ? "提问" : "AI"}\n\n${
            message.text || "（无内容）"
          }`
      ),
    ].join("\n");
    try {
      const ok = await call("export_markdown", { body });
      if (ok) onToast?.("已导出 AI 对话", "success");
    } catch (err) {
      onToast?.(String(err), "error");
    }
  };

  const handleSelectAgent = async (kind) => {
    try {
      await call("agent_select", { kind });
      setChoices((prev) => ({ ...prev, selected: kind }));
      onToast?.("已切换 AI CLI", "success");
    } catch (err) {
      onToast?.(String(err), "error");
    }
  };

  const sendConfirmed = async (material, previewId, confirmed, displayText) => {
    const requestId =
      typeof crypto !== "undefined" && crypto.randomUUID
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
    const userText = displayText || material.question;
    setPreview(null);
    setQuestion("");
    setSending(true);
    setActiveRequestId(requestId);
    const replyId = `r-${Date.now()}`;
    setMessages((prev) => [
      ...prev,
      { id: `u-${Date.now()}`, role: "user", text: userText },
      { id: replyId, role: "assistant", text: "" },
    ]);

    try {
      await callWithChannel(
        "agent_send",
        {
          projectId: project.id,
          requestId,
          material,
          previewId,
          confirmed,
        },
        (evt) => {
          if (evt?.kind === "delta" && evt.text) {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === replyId ? { ...m, text: m.text + evt.text } : m
              )
            );
          } else if (evt?.kind === "commit") {
            onToast?.(`已执行提交 ${evt.oid?.slice(0, 7) || ""}`, "success");
          } else if (evt?.kind === "auth_required") {
            setAgentTerm("login");
          }
        }
      );
    } catch (err) {
      onToast?.(String(err), "error");
      setMessages((prev) =>
        prev.map((m) =>
          m.id === replyId && !m.text ? { ...m, text: `出错：${String(err)}` } : m
        )
      );
    } finally {
      setSending(false);
      setActiveRequestId(null);
    }
  };

  const prepareMaterial = async (material, displayText) => {
    if (!project || sending || preparing) return;
    setPreparing(true);
    try {
      const prev = await call("agent_prepare", {
        projectId: project.id,
        material,
      });
      setLastMaterial(material);
      setLastDisplayText(displayText || material.question);
      if (prev) {
        setPreview(prev);
      } else {
        await sendConfirmed(material, null, null, displayText || material.question);
      }
    } catch (err) {
      onToast?.(String(err), "error");
    } finally {
      setPreparing(false);
    }
  };

  const handlePrepare = async () => {
    if (!project || !question.trim()) return;
    const q = question.trim();
    const material = {
      question: q,
      purpose: null,
      selected: (status?.files || []).slice(0, 20),
      commitOid: reference?.sha ?? null,
      paths: [],
    };
    await prepareMaterial(material, q);
  };

  // ChangesView / InsightsView 的快捷 AI 任务（审查、提交说明、报告、发布说明）
  useEffect(() => {
    if (!task?.id || !project) return;
    if (lastTaskRef.current === task.id) return;
    lastTaskRef.current = task.id;
    if (sending || preparing || preview) {
      pendingTaskRef.current = task;
      onTaskHandled?.(task.id);
      onToast?.("AI 正在处理上一个请求或等待预览确认，完成后将自动继续该任务。", "success");
      return;
    }
    prepareMaterial(task.material, task.label);
    onTaskHandled?.(task.id);
  }, [task?.id, project?.id]);

  // 发送/准备结束后自动执行排队中的快捷任务
  useEffect(() => {
    if (sending || preparing || preview || !project) return;
    const pending = pendingTaskRef.current;
    if (!pending) return;
    pendingTaskRef.current = null;
    prepareMaterial(pending.material, pending.label);
  }, [sending, preparing, preview, project?.id]);

  const handleCancel = async () => {
    if (!project || !activeRequestId) return;
    try {
      await call("agent_cancel", {
        projectId: project.id,
        requestId: activeRequestId,
      });
    } catch (err) {
      onToast?.(String(err), "error");
    }
  };

  const handleDiscardPreview = () => {
    if (preview?.id) {
      call("agent_discard_preview", { previewId: preview.id }).catch(() => {});
    }
    setPreview(null);
  };

  const agentItems = (choices.options || []).map((opt) => ({
    value: opt.kind,
    label: opt.label,
  }));

  if (!open) return null;

  return (
    <>
      <aside
        className="gc-floating-ai"
        role="dialog"
        aria-modal="false"
        aria-label="悬浮 AI 问答"
        onPointerDown={() => onFocus?.()}
        style={{
          transform: `translate3d(${offset.x}px, ${offset.y}px, 0)`,
          zIndex,
          width: size ? `${size.w}px` : undefined,
          height: size ? `${size.h}px` : undefined,
          maxWidth: "calc(100vw - 24px)",
          maxHeight: "calc(100vh - 96px)",
        }}
      >
        <div
          className="gc-ai-resize-edge is-top"
          role="separator"
          aria-orientation="horizontal"
          aria-label="拖动调整 AI 窗口高度"
          title="拖动调整高度"
          tabIndex={0}
          onPointerDown={beginResize("height")}
          onPointerMove={onResizePointerMove}
          onPointerUp={endResize}
          onPointerCancel={endResize}
          onKeyDown={handleResizeKeyDown("height")}
        />
        <div
          className="gc-ai-resize-edge is-left"
          role="separator"
          aria-orientation="vertical"
          aria-label="拖动调整 AI 窗口宽度"
          title="拖动调整宽度"
          tabIndex={0}
          onPointerDown={beginResize("width")}
          onPointerMove={onResizePointerMove}
          onPointerUp={endResize}
          onPointerCancel={endResize}
          onKeyDown={handleResizeKeyDown("width")}
        />
        {/* Draggable Liquid Glass Chrome Header */}
        <header
          className="gc-floating-ai-header"
          onPointerDown={onHeaderPointerDown}
          onPointerMove={onHeaderPointerMove}
          onPointerUp={onHeaderPointerUp}
          onPointerCancel={onHeaderPointerUp}
        >
          <div className="gc-floating-ai-title">
            <GripHorizontal size={14} className="gc-drag-grip" aria-hidden="true" />
            <Bot size={16} aria-hidden="true" />
            <div style={{ minWidth: 0 }}>
              <strong>AI 问答</strong>
              <span>{project?.name || "未选择仓库"}</span>
            </div>
          </div>
          <div className="gc-floating-ai-head-actions">
            <button
              type="button"
              className="gc-icon-ghost"
              aria-label="导出 AI 对话"
              title="导出 AI 对话"
              disabled={messages.length === 0}
              onClick={handleExportConversation}
            >
              <Download size={15} />
            </button>
            <button
              type="button"
              className="gc-icon-ghost"
              aria-label="最小化 AI 窗口"
              onClick={() => onOpenChange(false)}
            >
              <Minus size={15} />
            </button>
            <button
              type="button"
              className="gc-icon-ghost"
              aria-label="关闭 AI 窗口"
              onClick={() => onOpenChange(false)}
            >
              <X size={15} />
            </button>
          </div>
        </header>

        {/* Clean solid message reading area (no glass-on-glass) */}
        <div className="gc-floating-ai-body" ref={scrollBodyRef}>
          {messages.length === 0 ? (
            <div className="gc-floating-ai-empty">
              <Bot size={26} strokeWidth={1.6} aria-hidden="true" />
              <strong>随时提问，不遮挡当前视图</strong>
              <span>可拖动标题栏调整位置，发送前仍强制展示脱敏资料预览。</span>
            </div>
          ) : (
            messages.map((m) => (
              <div
                key={m.id}
                className={`gc-ai-bubble ${m.role === "user" ? "is-user" : "is-bot"}`}
              >
                {m.role === "user" ? (
                  m.text
                ) : m.text ? (
                  <div
                    className="gc-prose"
                    style={{ fontSize: 13, lineHeight: 1.6 }}
                    dangerouslySetInnerHTML={{ __html: renderMarkdown(m.text) }}
                  />
                ) : (
                  <span className="gc-row-actions">
                    <Spinner size="sm" aria-label="生成中" />
                    正在思考…
                  </span>
                )}
              </div>
            ))
          )}
        </div>

        {/* Bottom composer */}
        <div className="gc-floating-ai-composer">
          <div className="gc-floating-ai-model-row">
            {agentItems.length > 0 && (
              <Select
                aria-label="选择 AI 模型"
                size="sm"
                items={agentItems}
                value={choices.selected || agentItems[0]?.value}
                onValueChange={handleSelectAgent}
              />
            )}
            {sending && (
              <Button
                size="sm"
                destructive
                icon={<Square strokeWidth={1.75} />}
                onClick={handleCancel}
              >
                停止
              </Button>
            )}
            {choices.selected === "antigravity" && (
              <Button
                size="sm"
                icon={<LogIn strokeWidth={1.75} />}
                onClick={() => setAgentTerm("login")}
              >
                登录
              </Button>
            )}
          </div>
          {reference && (
            <div className="gc-ai-reference">
              <span>
                引用提交 <strong className="gc-mono">{shortSha(reference.sha)}</strong>
                {" · "}
                {reference.subject}
              </span>
              <button
                type="button"
                className="gc-icon-ghost"
                aria-label="移除引用提交"
                onClick={onClearReference}
              >
                <X size={13} />
              </button>
            </div>
          )}
          {terminalOnly ? (
            <div className="gc-ai-terminal-only">
              <span>当前 Agent 仅支持终端交互，无法在此问答。</span>
              <Button
                size="sm"
                variant="filled"
                icon={<TerminalIcon strokeWidth={1.75} />}
                onClick={() => setAgentTerm("agent")}
              >
                打开 Agent 终端
              </Button>
            </div>
          ) : (
          <div className="gc-floating-ai-input-row">
            <textarea
              className="gc-textarea gc-ai-textarea"
              placeholder="针对当前仓库提问…（⌘/Ctrl + Enter 发送）"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  handlePrepare();
                }
              }}
            />
            <Button
              variant="filled"
              size="sm"
              icon={<Send strokeWidth={1.75} />}
              aria-label="预览并发送"
              loading={preparing}
              disabled={!question.trim() || sending || !project}
              onClick={handlePrepare}
            />
          </div>
          )}
        </div>
      </aside>

      <AgentTerminalModal
        open={Boolean(agentTerm)}
        onOpenChange={(next) => !next && setAgentTerm(null)}
        mode={agentTerm}
        project={project}
        theme={theme}
      />

      <Modal
        open={Boolean(preview)}
        onOpenChange={(next) => !next && handleDiscardPreview()}
        title="确认外发资料"
        size="md"
        footer={
          <>
            <Button onClick={handleDiscardPreview}>放弃</Button>
            <Button
              variant="filled"
              onClick={() =>
                sendConfirmed(
                  lastMaterial,
                  preview.id,
                  preview.text,
                  lastDisplayText
                )
              }
            >
              确认发送
            </Button>
          </>
        }
      >
        <div className="gc-stack">
          <div className="gc-card-subtitle">
            将以下内容发送给{" "}
            <strong>
              {(choices.options || []).find((opt) => opt.kind === preview?.agent)
                ?.label ||
                preview?.agent ||
                "已选 CLI"}
            </strong>
            {preview?.incomplete ? "（已按 30,000 字符上限截断）" : ""}
          </div>
          <pre className="gc-code-block">{preview?.text}</pre>
        </div>
      </Modal>
    </>
  );
}
