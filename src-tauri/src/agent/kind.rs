use super::{cli_path, stop};
use crate::git;
use serde::{Deserialize, Serialize};
use std::{
    io::Read,
    os::unix::{fs::PermissionsExt, process::CommandExt},
    path::{Path, PathBuf},
    process::Stdio,
    sync::{Arc, Mutex},
    thread,
};

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Claude,
    Codex,
    Antigravity,
    Pi,
    CodeBuddy,
    Cursor,
    Gemini,
    GrokBuild,
    OpenCode,
    OpenClaw,
    Hermes,
    MiniMax,
    Kimi,
    DeepSeek,
    OhMyPi,
    Copilot,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Installed {
    pub kind: Kind,
    pub path: PathBuf,
    pub questions: bool,
}

#[derive(Serialize)]
pub struct Choice {
    pub kind: Kind,
    pub label: &'static str,
    pub questions: bool,
}

impl Kind {
    pub(crate) const ALL: [Self; 16] = [
        Self::Claude,
        Self::Codex,
        Self::Antigravity,
        Self::Pi,
        Self::CodeBuddy,
        Self::Cursor,
        Self::Gemini,
        Self::GrokBuild,
        Self::OpenCode,
        Self::OpenClaw,
        Self::Hermes,
        Self::MiniMax,
        Self::Kimi,
        Self::DeepSeek,
        Self::OhMyPi,
        Self::Copilot,
    ];

    pub(crate) fn plain_output(self) -> bool {
        matches!(
            self,
            Self::Cursor
                | Self::GrokBuild
                | Self::OpenClaw
                | Self::OpenCode
                | Self::Kimi
                | Self::OhMyPi
                | Self::Copilot
                | Self::MiniMax
        )
    }

    pub fn needs_login(self, error: &str) -> bool {
        if self != Self::Antigravity {
            return false;
        }
        let error = error.to_ascii_lowercase();
        error.contains("authentication required")
    }

    pub fn label(self) -> &'static str {
        match self {
            Self::Claude => "Claude Code",
            Self::Codex => "Codex CLI",
            Self::Antigravity => "Antigravity CLI",
            Self::Pi => "Pi",
            Self::CodeBuddy => "CodeBuddy Code",
            Self::Cursor => "Cursor Agent",
            Self::Gemini => "Gemini CLI",
            Self::GrokBuild => "Grok Build",
            Self::OpenCode => "OpenCode",
            Self::OpenClaw => "OpenClaw",
            Self::Hermes => "Hermes Agent",
            Self::MiniMax => "MiniMax Code",
            Self::Kimi => "Kimi Code",
            Self::DeepSeek => "DeepSeek Harness",
            Self::OhMyPi => "Oh My Pi",
            Self::Copilot => "GitHub Copilot CLI",
        }
    }

    pub(crate) fn executable_names(self) -> &'static [&'static str] {
        match self {
            Self::Claude => &["claude"],
            Self::Codex => &["codex"],
            Self::Antigravity => &["agy"],
            Self::Pi => &["pi"],
            Self::CodeBuddy => &["codebuddy", "cbc"],
            Self::Cursor => &["cursor-agent"],
            Self::Gemini => &["gemini"],
            Self::GrokBuild => &["grok", "grokbuild"],
            Self::OpenCode => &["opencode"],
            Self::OpenClaw => &["openclaw"],
            Self::Hermes => &["hermes"],
            Self::MiniMax => &["mcode"],
            Self::Kimi => &["kimi"],
            Self::DeepSeek => &["dsh"],
            Self::OhMyPi => &["omp"],
            Self::Copilot => &["copilot"],
        }
    }

    pub(crate) fn detect(self, dirs: &[PathBuf]) -> Option<Installed> {
        let mut visited = std::collections::HashSet::new();
        let mut fallback = None;
        for path in dirs
            .iter()
            .flat_map(|dir| {
                self.executable_names()
                    .iter()
                    .map(move |name| dir.join(name))
            })
            .filter(|path| visited.insert(path.clone()))
            .filter(|path| {
                path.metadata()
                    .is_ok_and(|m| m.is_file() && m.permissions().mode() & 0o111 != 0)
            })
        {
            if self.supports_questions(&path).unwrap_or(false) {
                return Some(Installed {
                    kind: self,
                    path,
                    questions: true,
                });
            }
            fallback.get_or_insert(Installed {
                kind: self,
                path,
                questions: false,
            });
        }
        fallback
    }

    fn supports_questions(self, path: &Path) -> Result<bool, String> {
        let (args, flags): (&[&str], &[&str]) = match self {
            Kind::Claude => (&["--help"], &["--output-format", "--resume", "--tools"]),
            Kind::Codex => (
                &["exec", "--help"],
                &["--sandbox", "--ignore-user-config", "--json", "resume"],
            ),
            Kind::Antigravity => (
                &["--help"],
                &[
                    "--input-format",
                    "--output-format",
                    "--sandbox",
                    "--disable-slash-commands",
                    "--settings",
                    "--print-timeout",
                    "--conversation",
                ],
            ),
            Kind::Pi => (
                &["--help"],
                &[
                    "--print",
                    "--mode",
                    "--no-tools",
                    "--no-extensions",
                    "--no-mcp",
                    "--no-context-files",
                    "--session-id",
                ],
            ),
            Kind::CodeBuddy => (
                &["--help"],
                &[
                    "--print",
                    "--output-format",
                    "--tools",
                    "--strict-mcp-config",
                    "--setting-sources",
                    "--resume",
                ],
            ),
            Kind::Cursor => (
                &["--help"],
                &[
                    "--print",
                    "--mode",
                    "--sandbox",
                    "--output-format",
                    "--trust",
                ],
            ),
            Kind::Gemini => (&["--help"], &["--approval-mode", "--output-format", "plan"]),
            Kind::GrokBuild => (&["--help"], &["--print", "--tools", "--output-format"]),
            Kind::OpenCode => (&["run", "--help"], &["--standalone", "--agent"]),
            Kind::OpenClaw => (&["infer", "model", "run", "--help"], &["--prompt-stdin"]),
            Kind::Kimi => (&["--help"], &["--print", "--plan", "--quiet", "--prompt"]),
            Kind::OhMyPi => (
                &["--help"],
                &["--print", "--no-tools", "--no-extensions", "--no-mcp"],
            ),
            Kind::Copilot => (
                &["--help"],
                &[
                    "--prompt",
                    "--silent",
                    "--available-tools",
                    "--disable-builtin-mcps",
                    "--disable-mcp-server",
                ],
            ),
            Kind::MiniMax => (&["exec", "--help"], &["--mode", "lightweight"]),
            Kind::Hermes | Kind::DeepSeek => return Ok(false),
        };
        let dir = tempfile::tempdir().map_err(|e| e.to_string())?;
        let log_path = dir.path().join("help.txt");
        let log = std::fs::File::create(&log_path).map_err(|e| e.to_string())?;
        let mut child = git::command(path, dir.path())
            .env("PATH", cli_path(path))
            .args(args)
            .stdin(Stdio::null())
            .stdout(log.try_clone().map_err(|e| e.to_string())?)
            .stderr(log)
            .process_group(0)
            .spawn()
            .map_err(|e| format!("无法启动 {}：{e}", self.label()))?;
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(5);
        loop {
            if child.try_wait().map_err(|e| e.to_string())?.is_some() {
                break;
            }
            if std::time::Instant::now() >= deadline {
                stop(&Arc::new(Mutex::new(Some(child.id()))));
                let _ = child.kill();
                let _ = child.wait();
                return Err(format!("{} 检测超时。", self.label()));
            }
            thread::sleep(std::time::Duration::from_millis(25));
        }
        let mut help = String::new();
        std::fs::File::open(&log_path)
            .and_then(|file| file.take(131072).read_to_string(&mut help))
            .map_err(|e| e.to_string())?;
        Ok(flags.iter().all(|flag| help.contains(flag)))
    }
}
