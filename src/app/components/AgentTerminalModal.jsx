import { Modal } from "glisse";
import { TerminalPane } from "./TerminalPane.jsx";

/**
 * Antigravity 登录终端（agent_login_open）与仅终端类 Agent（agent_terminal_open）的承载窗口。
 * 两者在后端共用同一个终端槽位，因此同一时间只会有一个会话。
 */
export function AgentTerminalModal({ open, onOpenChange, mode, project, theme }) {
  const isLogin = mode === "login";
  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title={isLogin ? "Antigravity 登录" : "Agent 终端"}
      size="md"
    >
      <div className="gc-stack">
        <div className="gc-card-subtitle">
          {isLogin
            ? "在下方终端按提示完成登录，完成后关闭窗口并重新发送问题。"
            : `当前 Agent 仅支持终端交互，工作目录：${project?.path || ""}`}
        </div>
        {open && (
          <TerminalPane
            mode={isLogin ? "login" : "agent"}
            projectId={project?.id}
            theme={theme}
            active={open}
          />
        )}
      </div>
    </Modal>
  );
}
