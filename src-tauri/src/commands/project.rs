use crate::{
    app::{background, App, Result},
    git, workbench, workspace,
    workspace::Project,
};
use notify::{RecursiveMode, Watcher};
use serde::Serialize;
use std::{
    collections::{HashMap, HashSet},
    path::PathBuf,
    time::Duration,
};
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_dialog::DialogExt;
use workspace::Settings;

#[tauri::command]
pub fn project_list(state: State<App>) -> Settings {
    state.settings.lock().unwrap().clone()
}

#[tauri::command]
pub async fn project_open(
    app: AppHandle,
    kind: Option<workspace::ProjectKind>,
) -> Result<Option<Project>> {
    background(move || {
        let title = match kind {
            Some(workspace::ProjectKind::Git) => "选择要打开的 Git 仓库",
            Some(workspace::ProjectKind::Folder) => "选择要巡检的父目录",
            None => "打开仓库或文件夹",
        };
        let Some(folder) = app.dialog().file().set_title(title).blocking_pick_folder() else {
            return Ok(None);
        };
        let path = workspace::workflow_path(&folder.into_path().map_err(|e| e.to_string())?, kind)?;
        let state = app.state::<App>();
        state.update(|settings| {
            let project = settings.register(path);
            settings.selected = Some(project.id.clone());
            Ok(Some(project))
        })
    })
    .await
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ChildRepository {
    relative_path: PathBuf,
    project_id: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ChildRepositories {
    repositories: Vec<ChildRepository>,
    unreadable_count: usize,
}

#[tauri::command]
pub async fn project_scan_children(
    app: AppHandle,
    parent_project_id: String,
) -> Result<ChildRepositories> {
    background(move || {
        let state = app.state::<App>();
        let parent = state.project(&parent_project_id)?;
        let scan = workspace::scan_children(&parent.path)?;
        let settings = state.settings.lock().unwrap();
        let project_ids: HashMap<_, _> =
            settings.projects.iter().map(|p| (&p.path, &p.id)).collect();
        let repositories = scan
            .paths
            .into_iter()
            .map(|relative_path| {
                let project_id = project_ids
                    .get(&parent.path.join(&relative_path))
                    .map(|id| id.to_string());
                ChildRepository {
                    relative_path,
                    project_id,
                }
            })
            .collect();
        Ok(ChildRepositories {
            repositories,
            unreadable_count: scan.unreadable_count,
        })
    })
    .await
}

#[tauri::command]
pub async fn project_open_child(
    app: AppHandle,
    parent_project_id: String,
    relative_path: PathBuf,
) -> Result<Project> {
    background(move || {
        let state = app.state::<App>();
        let parent = state.project(&parent_project_id)?;
        let path = workspace::open_child(&parent.path, &relative_path)?;
        state.update(|settings| {
            if !settings.projects.iter().any(|p| p.id == parent.id) {
                return Err("父项目已移除。".into());
            }
            Ok(settings.register(path))
        })
    })
    .await
}

#[tauri::command]
pub async fn project_select(app: AppHandle, project_id: String) -> Result<()> {
    background(move || {
        let state = app.state::<App>();
        let p = state.project(&project_id)?;
        state.update(|s| {
            if !s.projects.iter().any(|item| item.id == project_id) {
                return Err("项目已移除。".into());
            }
            s.selected = Some(project_id);
            Ok(())
        })?;
        let mut slot = state.watcher.lock().unwrap();
        if state.settings.lock().unwrap().selected.as_deref() != Some(&p.id) {
            return Ok(());
        }
        let event_id = p.id.clone();
        let emitter = app.clone();
        let (changed, changes) = std::sync::mpsc::sync_channel(1);
        let mut watcher = notify::recommended_watcher(move |e: notify::Result<notify::Event>| {
            if e.is_ok_and(|event| !event.kind.is_access()) {
                let _ = changed.try_send(());
            }
        })
        .map_err(|e| e.to_string())?;
        // Read after the batch, including Git's final lockfile rename.
        std::thread::spawn(move || {
            while changes.recv().is_ok() {
                std::thread::sleep(Duration::from_millis(130));
                let _ = changes.try_recv();
                let _ = emitter.emit("workspace-changed", &event_id);
            }
        });
        let mut paths = HashSet::from([p.path.clone()]);
        let mut mode = RecursiveMode::NonRecursive;
        for option in ["--absolute-git-dir", "--git-common-dir"] {
            if let Ok(path) = git::read_at(&p.path, &["rev-parse", option]) {
                mode = RecursiveMode::Recursive;
                if let Ok(path) = p.path.join(path).canonicalize() {
                    paths.insert(path);
                }
            }
        }
        for path in paths {
            let _ = watcher.watch(&path, mode);
        }
        *slot = Some(watcher);
        Ok(())
    })
    .await
}

#[tauri::command]
pub fn project_remove(state: State<App>, project_id: String) -> Result<Settings> {
    let project = state.project(&project_id)?;
    let _write = workbench::lock_write(&state, &project)?;
    let agents = state.agents.lock().unwrap();
    if agents.contains_key(&project_id) {
        return Err("Agent 任务正在运行，请等待完成或先停止任务。".into());
    }
    let mut previews = state.push_previews.lock().unwrap();
    let next = state.update(|s| {
        s.remove(&project_id)?;
        Ok(s.clone())
    })?;
    state.terminal.lock().unwrap().remove(&project_id);
    state.sessions.lock().unwrap().remove(&project_id);
    previews.invalidate(&project_id);
    Ok(next)
}

#[tauri::command]
pub fn project_restore(state: State<App>, project_id: String) -> Result<Settings> {
    state.update(|s| {
        s.restore(&project_id)?;
        Ok(s.clone())
    })
}
