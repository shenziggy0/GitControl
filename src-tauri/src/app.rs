use crate::commands::project::{upgrade_watcher, ActiveWatch};
use crate::{
    agent, git, terminal, workbench, workspace,
    workspace::{Project, Settings},
};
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

#[derive(Clone, PartialEq, Eq)]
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

type ChildIdentities = HashMap<PathBuf, crate::repository_identity::RepositoryIdentity>;

#[derive(Default)]
pub(crate) struct ChildScans(HashMap<String, (String, ChildIdentities)>);

impl ChildScans {
    pub fn begin(&mut self, parent: &str) -> String {
        let id = uuid::Uuid::new_v4().to_string();
        // Revoke the previous list before any fallible path or Git lookup.
        self.0
            .insert(parent.to_owned(), (id.clone(), HashMap::new()));
        id
    }
    pub fn publish(&mut self, parent: &str, id: &str, items: ChildIdentities) -> Result<()> {
        let (_, slot) = self
            .0
            .get_mut(parent)
            .filter(|(current, _)| current == id)
            .ok_or("该扫描已失效。")?;
        *slot = items;
        Ok(())
    }
    pub fn lookup(
        &self,
        parent: &str,
        id: &str,
        path: &std::path::Path,
    ) -> Result<crate::repository_identity::RepositoryIdentity> {
        self.0
            .get(parent)
            .filter(|(current, _)| current == id)
            .and_then(|(_, items)| items.get(path))
            .cloned()
            .ok_or("请重新扫描子仓库。".into())
    }
    pub fn remove(&mut self, parent: &str) {
        self.0.remove(parent);
    }
}

#[cfg_attr(test, derive(Default))]
pub(crate) struct App {
    pub(crate) root: PathBuf,
    pub(crate) settings: Mutex<Settings>,
    pub(crate) remotes: Mutex<HashMap<String, git::Remote>>,
    pub(crate) history: Mutex<HashMap<String, git::HistoryCache>>,
    pub(crate) checking: Mutex<HashSet<String>>,
    pub(crate) scanned_children: Mutex<ChildScans>,
    pub(crate) discovery: Mutex<Option<crate::discovery::Discovery>>,
    pub(crate) watcher: Mutex<Option<ActiveWatch>>,
    pub(crate) terminal: Mutex<HashMap<String, terminal::Terminal>>,
    pub(crate) agents: Mutex<HashMap<String, Request>>,
    pub(crate) sessions: Mutex<HashMap<String, AgentSession>>,
    pub(crate) installed_agents: Mutex<Vec<agent::Installed>>,
    pub(crate) agent_preview: Mutex<Option<agent::outbound::Ticket>>,
    pub(crate) agent_generation: AtomicU64,
    pub(crate) journal: Mutex<HashMap<String, Journal>>,
    pub(crate) writes: Mutex<HashSet<PathBuf>>,
    pub(crate) push_previews: Mutex<workbench::PushPreviews>,
}
impl App {
    pub(crate) fn project(&self, id: &str) -> Result<Project> {
        let (project, identity) = {
            let settings = self.settings.lock().unwrap();
            let project = settings
                .projects
                .iter()
                .find(|p| p.id == id)
                .cloned()
                .ok_or("项目已移除。")?;
            (project, settings.discovered.get(id).cloned())
        };
        if project.git_expected && std::fs::symlink_metadata(project.path.join(".git")).is_err() {
            return Err("已登记仓库缺少 .git 或目录不可访问，请检查后重试。".into());
        }
        if let Some(identity) = identity {
            identity.verify(&project.path)?;
        }
        Ok(project)
    }
    // A broken or missing project must still be removable from the list.
    pub(crate) fn registered_project(&self, id: &str) -> Result<Project> {
        self.settings
            .lock()
            .unwrap()
            .projects
            .iter()
            .find(|p| p.id == id)
            .cloned()
            .ok_or("项目已移除。".into())
    }
    pub(crate) fn checked_child(
        &self,
        parent: &Project,
        relative: &std::path::Path,
        scan_id: &str,
    ) -> Result<(PathBuf, crate::repository_identity::RepositoryIdentity)> {
        let identity = self
            .scanned_children
            .lock()
            .unwrap()
            .lookup(&parent.id, scan_id, relative)?;
        let path = workspace::open_child(&parent.path, relative)?;
        identity.verify(&path)?;
        Ok((path, identity))
    }
    pub(crate) fn update<T>(&self, edit: impl FnOnce(&mut Settings) -> Result<T>) -> Result<T> {
        self.update_checked(edit, || Ok(()))
    }
    pub(crate) fn update_checked<T>(
        &self,
        edit: impl FnOnce(&mut Settings) -> Result<T>,
        check: impl FnOnce() -> Result<()>,
    ) -> Result<T> {
        let mut slot = self.settings.lock().unwrap();
        let mut settings = slot.clone();
        let result = edit(&mut settings)?;
        workspace::save_checked(&self.root.join("settings.json"), &settings, check)?;
        settings.pending_kinds = false;
        if slot.agent_kind != settings.agent_kind {
            self.reset_agent_sessions();
        }
        *slot = settings;
        Ok(result)
    }
    // Record only confirmed reads, using the current settings under the same lock as registration.
    // A late folder result must never downgrade a repository or recreate a removed entry.
    pub(crate) fn observe_kind(&self, project: &Project, kind: &str) -> Result<()> {
        if project.id.is_empty() {
            return Ok(());
        }
        let mut slot = self.settings.lock().unwrap();
        let index = slot
            .projects
            .iter()
            .position(|p| p.id == project.id && p.path == project.path)
            .ok_or("项目已移除或路径已变化。")?;
        let expected = slot.projects[index].git_expected;
        if kind != "git" {
            return if expected {
                Err("仓库状态已变化，请刷新。".into())
            } else {
                Ok(())
            };
        }
        if !expected || slot.pending_kinds {
            let mut next = slot.clone();
            next.projects[index].git_expected = true;
            next.pending_kinds = false;
            workspace::save(&self.root.join("settings.json"), &next)?;
            *slot = next;
        }
        let active = slot.selected.as_deref() == Some(project.id.as_str());
        // Selection takes watcher before settings. Never wait for a watcher under settings.
        drop(slot);
        if active {
            upgrade_watcher(self, &project.id);
        }
        Ok(())
    }

    pub(crate) fn read_summary(
        &self,
        p: &Project,
        cache: &HashMap<String, git::Remote>,
    ) -> Result<git::ChildSummary> {
        let summary = git::child_summary(p, cache)?;
        self.observe_kind(p, &summary.kind)?;
        Ok(summary)
    }

    pub(crate) fn reset_agent_sessions(&self) {
        self.agent_preview.lock().unwrap().take();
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

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn converted_folder_is_promoted_once_and_missing_marker_never_drops_it_from_reports() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().canonicalize().unwrap();
        let state = App {
            root: root.join("config"),
            ..Default::default()
        };
        let disk = || workspace::load::<Settings>(&state.root.join("settings.json")).unwrap();
        let add = |name: &str| {
            let p = root.join(name);
            fs::create_dir(&p).unwrap();
            state.update(|s| Ok(s.register(p))).unwrap()
        };
        let normal = add("normal");
        let converted = add("converted");
        let cache = HashMap::new();
        let read = |item: &Project| state.read_summary(&state.project(&item.id)?, &cache);
        assert_eq!(read(&converted).unwrap().kind, "folder");
        assert!(!disk().projects[1].git_expected);
        for item in [&normal, &converted] {
            git::read_at(&item.path, &["init", "-q", "-b", "main"]).unwrap();
        }
        let status = git::status(&normal).unwrap();
        state.observe_kind(&normal, &status.kind).unwrap();
        assert!(disk().projects[0].git_expected);
        assert!(!disk().projects[1].git_expected);
        assert_eq!(read(&converted).unwrap().kind, "git");
        assert!(
            state
                .registered_project(&converted.id)
                .unwrap()
                .git_expected
        );
        assert!(disk().projects.iter().all(|item| item.git_expected));
        assert!(state.observe_kind(&converted, "folder").is_err());
        fs::rename(converted.path.join(".git"), root.join("removed")).unwrap();
        let entries = disk().projects;
        let results = entries.iter().map(read).collect::<Vec<_>>();
        assert_eq!(results.len(), 2);
        assert_eq!(results[0].as_ref().unwrap().kind, "git");
        assert!(results[1].is_err());
        assert!(git::status(&entries[1]).is_err());
        fs::rename(root.join("removed"), converted.path.join(".git")).unwrap();
        assert_eq!(read(&converted).unwrap().kind, "git");
        state.update(|s| s.remove(&converted.id)).unwrap();
        assert!(state.observe_kind(&converted, "git").is_err());
        assert_eq!(disk().projects.len(), 1);
    }

    #[test]
    fn legacy_kind_is_saved_after_a_successful_read_without_reselecting() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().canonicalize().unwrap();
        let state = App {
            root: root.join("config"),
            ..Default::default()
        };
        let path = root.join("repo");
        fs::create_dir(&path).unwrap();
        let project = state.update(|s| Ok(s.register(path.clone()))).unwrap();
        git::read_at(&path, &["init", "-q", "-b", "main"]).unwrap();
        state.settings.lock().unwrap().learn_repository_kinds();
        let current = state.project(&project.id).unwrap();
        assert!(current.git_expected);
        state.read_summary(&current, &HashMap::new()).unwrap();
        fs::rename(path.join(".git"), root.join("missing")).unwrap();
        let saved: Settings = workspace::load(&state.root.join("settings.json")).unwrap();
        assert!(saved.projects[0].git_expected);
        assert!(git::status(&saved.projects[0]).is_err());
    }
}
