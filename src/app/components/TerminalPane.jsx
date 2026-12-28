import { useEffect, useRef, useState } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import { call, callWithChannel } from "../api/client.js";

const DARK_THEME = {
  background: "#1c1c1e",
  foreground: "#f2f2f7",
  cursor: "#0a84ff",
  selectionBackground: "rgba(10,132,255,0.35)",
};

const LIGHT_THEME = {
  background: "#f7f7fa",
  foreground: "#1d1d1f",
  cursor: "#007aff",
  selectionBackground: "rgba(0,122,255,0.22)",
};

function resolveDark(themeProp) {
  const attr =
    typeof document !== "undefined"
      ? document.documentElement.getAttribute("data-theme")
      : null;
  if (attr === "dark") return true;
  if (attr === "light") return false;
  return themeProp === "dark";
}

export function TerminalPane({
  projectId,
  mode = "project",
  theme = "light",
  active = true,
  fill = false,
}) {
  const hostRef = useRef(null);
  const termRef = useRef(null);
  const fitRef = useRef(null);
  const sessionRef = useRef(null);
  const [error, setError] = useState("");

  // Update xterm colors live without restarting the PTY session
  useEffect(() => {
    const syncTheme = () => {
      if (termRef.current) {
        termRef.current.options.theme = resolveDark(theme)
          ? DARK_THEME
          : LIGHT_THEME;
      }
    };
    syncTheme();
    const mo = new MutationObserver(syncTheme);
    mo.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme"],
    });
    return () => mo.disconnect();
  }, [theme]);

  useEffect(() => {
    if (!active || !hostRef.current) return;
    setError("");
    const term = new Terminal({
      cursorBlink: true,
      fontSize: 12.5,
      fontFamily: '"SF Mono", ui-monospace, SFMono-Regular, Menlo, monospace',
      theme: resolveDark(theme) ? DARK_THEME : LIGHT_THEME,
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(hostRef.current);
    if (hostRef.current.clientWidth > 0 && hostRef.current.clientHeight > 0) {
      fit.fit();
    }
    termRef.current = term;
    fitRef.current = fit;

    const decodeBase64 = (b64) => {
      const binary = atob(b64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) {
        bytes[i] = binary.charCodeAt(i);
      }
      return bytes;
    };

    let closed = false;
    const onEvent = (evt) => {
      if (closed) return;
      if (evt?.kind === "output" && typeof evt.data === "string") {
        try {
          term.write(decodeBase64(evt.data));
        } catch {
          term.write(evt.data);
        }
      } else if (evt?.kind === "data" && typeof evt.data === "string") {
        term.write(evt.data);
      } else if (evt?.kind === "exit") {
        term.write("\r\n[终端会话已结束]\r\n");
      }
    };

    const cmd =
      mode === "login"
        ? "agent_login_open"
        : mode === "agent"
        ? "agent_terminal_open"
        : "terminal_open";
    const args =
      mode === "login"
        ? { rows: term.rows || 24, cols: term.cols || 80 }
        : { projectId, rows: term.rows || 24, cols: term.cols || 80 };

    callWithChannel(cmd, args, onEvent)
      .then((id) => {
        if (closed) {
          call("terminal_close", { projectId: mode === "project" ? projectId : "antigravity-login", id }).catch(() => {});
          return;
        }
        sessionRef.current = id;
      })
      .catch((err) => {
        if (!closed) setError(String(err));
      });

    const dataDispose = term.onData((data) => {
      const id = sessionRef.current;
      if (!id) return;
      call("terminal_write", {
        projectId: mode === "project" ? projectId : "antigravity-login",
        id,
        data,
      }).catch(() => {});
    });

    const ro = new ResizeObserver(() => {
      const host = hostRef.current;
      // 最小化时容器为 display:none，跳过拟合；再次显示时 ResizeObserver 会重新触发
      if (!host || host.clientWidth === 0 || host.clientHeight === 0) return;
      try {
        fit.fit();
        const id = sessionRef.current;
        if (id) {
          call("terminal_resize", {
            projectId: mode === "project" ? projectId : "antigravity-login",
            id,
            rows: term.rows,
            cols: term.cols,
          }).catch(() => {});
        }
      } catch {
        // Ignore transient resize errors while hidden
      }
    });
    ro.observe(hostRef.current);

    return () => {
      closed = true;
      ro.disconnect();
      dataDispose.dispose();
      const id = sessionRef.current;
      sessionRef.current = null;
      if (id) {
        call("terminal_close", {
          projectId: mode === "project" ? projectId : "antigravity-login",
          id,
        }).catch(() => {});
      }
      term.dispose();
    };
  }, [active, projectId, mode]);

  if (error) {
    return <div className="gc-alert-banner error">{error}</div>;
  }

  return (
    <div
      ref={hostRef}
      className={`gc-terminal-box ${fill ? "is-fill" : ""}`}
      aria-label="内置终端"
    />
  );
}
