use crate::{
    agent, git, terminal, workbench, workspace,
    workspace::{Project, Settings},
};
use notify::RecommendedWatcher;
use serde::{Deserialize, Serialize};
use std::{
    collections::{HashMap, HashSet},
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        Arc, Mutex,
    },
};

pub(crate) type Result<T> = std::result::Result<T, String>;
pub(crate) const AGENT_LOGIN_TERMINAL: &str = "antigravity-login";

#[derive(Clone)]
pub(crate) struct Request {
    pub(crate) pid: agent::Running,
    pub(crate) canceled: Arc<AtomicBool>,
    pub(crate) writes: Arc<AtomicBool>,
    pub(crate) id: String,
}
#[derive(Clone, Deserialize, Serialize)]
pub(crate) struct Journal {
    pub(crate) head: Option<String>,
    pub(crate) outcome: Option<String>,
    pub(crate) running: bool,
}

#[derive(Serialize)]
pub(crate) struct AgentChoices {
    pub(crate) options: Vec<agent::Choice>,
    pub(crate) selected: Option<agent::Kind>,
}

#[derive(Clone)]
pub(crate) enum AgentSession {
    Native(String),
    LastExchange(String),
}

pub(crate) fn active_agent(
    preference: Option<agent::Kind>,
    installed: &[agent::Installed],
) -> Option<&agent::Installed> {
    installed
        .iter()
        .find(|cli| Some(cli.kind) == preference)
        .or_else(|| installed.iter().find(|cli| cli.questions))
        .or_else(|| installed.first())
}

pub(crate) struct App {
    pub(crate) root: PathBuf,
    pub(crate) settings: Mutex<Settings>,
    pub(crate) remotes: Mutex<HashMap<String, git::Remote>>,
    pub(crate) checking: Mutex<HashSet<String>>,
    pub(crate) watcher: Mutex<Option<RecommendedWatcher>>,
    pub(crate) terminal: Mutex<HashMap<String, terminal::Terminal>>,
    pub(crate) agents: Mutex<HashMap<String, Request>>,
    pub(crate) sessions: Mutex<HashMap<String, AgentSession>>,
    pub(crate) installed_agents: Mutex<Vec<agent::Installed>>,
    pub(crate) agent_generation: AtomicU64,
    pub(crate) journal: Mutex<HashMap<String, Journal>>,
    pub(crate) writes: Mutex<HashSet<PathBuf>>,
    pub(crate) push_previews: Mutex<workbench::PushPreviews>,
}
impl App {
    pub(crate) fn project(&self, id: &str) -> Result<Project> {
        self.settings
            .lock()
            .unwrap()
            .projects
            .iter()
            .find(|p| p.id == id)
            .cloned()
            .ok_or("项目已移除。".into())
    }
    pub(crate) fn update<T>(&self, edit: impl FnOnce(&mut Settings) -> Result<T>) -> Result<T> {
        let mut slot = self.settings.lock().unwrap();
        let mut settings = slot.clone();
        let result = edit(&mut settings)?;
        workspace::save(&self.root.join("settings.json"), &settings)?;
        if slot.agent_kind != settings.agent_kind {
            self.reset_agent_sessions();
        }
        *slot = settings;
        Ok(result)
    }
    pub(crate) fn reset_agent_sessions(&self) {
        self.agent_generation.fetch_add(1, Ordering::SeqCst);
        self.sessions.lock().unwrap().clear();
    }

    pub(crate) fn save_journal(&self, key: String, record: Journal) -> Result<()> {
        let mut entries = self.journal.lock().unwrap();
        let previous = entries.insert(key.clone(), record);
        if let Err(error) = workspace::save(&self.root.join("commits.json"), &*entries) {
            if let Some(v) = previous {
                entries.insert(key, v);
            } else {
                entries.remove(&key);
            }
            return Err(error);
        }
        Ok(())
    }
    pub(crate) fn clear_journal(&self, key: &str) -> Result<()> {
        let mut entries = self.journal.lock().unwrap();
        if let Some(old) = entries.remove(key) {
            if let Err(e) = workspace::save(&self.root.join("commits.json"), &*entries) {
                entries.insert(key.into(), old);
                return Err(e);
            }
        }
        Ok(())
    }
    pub(crate) fn commit_selected(
        &self,
        project: &Project,
        request_id: &str,
        expected: &git::Status,
        changes: &[git::Change],
        message: &str,
    ) -> Result<String> {
        let _write = workbench::lock_write(self, project)?;
        let key = format!("{}/{}", project.id, request_id);
        if let Some(record) = self.journal.lock().unwrap().get(&key) {
            return record
                .outcome
                .clone()
                .ok_or_else(|| "上次提交结果待核查，请检查当前历史与暂存区。".into());
        }
        let current = git::status(project)?;
        if current.branch != expected.branch
            || current.head != expected.head
            || !changes.iter().all(|change| current.files.contains(change))
        {
            return Err("分支或选中的改动已改变，请重新核对。".into());
        }
        self.save_journal(
            key.clone(),
            Journal {
                head: expected.head.clone(),
                outcome: None,
                running: true,
            },
        )?;
        match git::commit(project, expected, changes, message) {
            Ok(oid) => {
                self.save_journal(
                    key,
                    Journal {
                        head: expected.head.clone(),
                        outcome: Some(oid.clone()),
                        running: false,
                    },
                )
                .map_err(|e| format!("提交 {oid} 已生成，但提交记录保存失败：{e}"))?;
                Ok(oid)
            }
            Err(error) => {
                if git::status(project).is_ok_and(|s| s.head == expected.head) {
                    self.clear_journal(&key)?;
                }
                Err(error)
            }
        }
    }
}

pub(crate) async fn background<T: Send + 'static>(
    work: impl FnOnce() -> Result<T> + Send + 'static,
) -> Result<T> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|e| e.to_string())?
}
