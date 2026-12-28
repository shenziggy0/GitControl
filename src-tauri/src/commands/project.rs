use crate::{
    app::{background, App, Result},
    git, workbench, workspace,
    repository_identity::{IndexState,RepositoryIdentity},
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
        open_project(&state,path).map(Some)
    })
    .await
}
fn open_project(state:&App,path:PathBuf)->Result<Project>{
    let repo=if path.join(".git").try_exists().map_err(|e|e.to_string())?{
        let identity=RepositoryIdentity::read(&path)?;
        let index=IndexState::capture(&path,&identity)?;
        index.check(&path,&identity)?;
        Some((identity,index))
    }else{None};
    state.update_checked(|settings|{
        let project=settings.register(path.clone());
        settings.selected=Some(project.id.clone());
        Ok(project)
    },||{
        if let Some((identity,index))=&repo{
            identity.verify(&path)?;
            index.verify(&path,identity)?;
        }else if path.join(".git").try_exists().map_err(|e|e.to_string())?{
            return Err("项目类型已变化，请重新选择。".into());
        }
        Ok(())
    })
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
    scan_id: String,
    repositories: Vec<ChildRepository>,
    unreadable_count: usize,
}

#[tauri::command]
pub async fn project_scan_children(
    app: AppHandle,
    parent_project_id: String,
) -> Result<ChildRepositories> {
    let scan_id = app
        .state::<App>()
        .scanned_children
        .lock()
        .unwrap()
        .begin(&parent_project_id);
    background(move || {
        let state = app.state::<App>();
        let parent = state.project(&parent_project_id)?;
        let scan = workspace::scan_children(&parent.path)?;
        state
            .scanned_children
            .lock()
            .unwrap()
            .publish(&parent.id, &scan_id, scan.identities)?;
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
            scan_id,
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
    scan_id: String,
) -> Result<Project> {
    background(move || open_child(&app.state::<App>(),&parent_project_id,&relative_path,&scan_id)).await
}

fn open_child(state:&App,parent_project_id:&str,relative_path:&std::path::Path,scan_id:&str)->Result<Project>{
        let parent = state.project(parent_project_id)?;
        let (path, identity) = state.checked_child(&parent, relative_path, scan_id)?;
        let index=IndexState::capture(&path,&identity)?;
        index.check(&path,&identity)?;
        state.update_checked(
            |settings| {
                if !settings.projects.iter().any(|p| p.id == parent.id) {
                    return Err("父项目已移除。".into());
                }
                settings.register_verified(path.clone(), identity.clone())
            },
            || {
                identity.verify(&path)?;
                index.verify(&path,&identity)?;
                state.scanned_children.lock().unwrap().lookup(
                    &parent.id,
                    scan_id,
                    relative_path,
                )?;
                Ok(())
            },
        )
}

#[tauri::command]
pub async fn project_select(app: AppHandle, project_id: String) -> Result<bool> {
    background(move || install_watcher(&app, &project_id, true)).await
}

// A retry may only use the current selection; it must never select a project.
#[tauri::command]
pub async fn project_watch(app: AppHandle, project_id: String) -> Result<bool> {
    background(move || install_watcher(&app, &project_id, false)).await
}

fn install_watcher(app: &AppHandle, id: &str, select: bool) -> Result<bool> {
    let emitter = app.clone();
    watch_project(&app.state::<App>(), id, select, move |event, project| {
        if emitter
            .state::<App>()
            .settings
            .lock()
            .unwrap()
            .selected
            .as_deref()
            == Some(project)
        {
            let _ = emitter.emit(event, project);
        }
    })
}

type EmitWatch = std::sync::Arc<dyn Fn(&'static str, &str) + Send + Sync>;
pub(crate) struct ActiveWatch {
    _watcher: notify::RecommendedWatcher,
    project_id: String,
    recursive: bool,
    emit: EmitWatch,
}

// A status, summary or activity read may be the first to observe git init. Build
// the new watcher before releasing the old one and refresh once to cover the swap.
pub(crate) fn upgrade_watcher(state: &App, id: &str) {
    let mut slot = state.watcher.lock().unwrap();
    let Some(current) = slot.as_ref().filter(|w| w.project_id == id && !w.recursive) else {
        return;
    };
    let selected = || state.settings.lock().unwrap().selected.as_deref() == Some(id);
    if !selected() {
        return;
    }
    let emit = current.emit.clone();
    let next = state
        .project(id)
        .ok()
        .and_then(|p| build_watcher(&p, emit.clone()));
    if !selected() {
        return;
    }
    let ready = next.is_some() && state.project(id).is_ok();
    if ready {
        *slot = next;
    }
    drop(slot);
    emit(
        if ready {
            "workspace-changed"
        } else {
            "watch-degraded"
        },
        id,
    );
}

fn watch_project(
    state: &App,
    id: &str,
    select: bool,
    emit: impl Fn(&'static str, &str) + Send + Sync + 'static,
) -> Result<bool> {
    // Serialize replacement and retry. A registered selection is valid even if
    // its worktree is temporarily unreadable. Stop the previous listener first.
    let mut slot = state.watcher.lock().unwrap();
    if select {
        state.update(|s| {
            if !s.projects.iter().any(|p| p.id == id) {
                return Err("项目已移除。".into());
            }
            s.selected = Some(id.to_owned());
            Ok(())
        })?;
    }
    let selected = || state.settings.lock().unwrap().selected.as_deref() == Some(id);
    if !selected() {
        return Ok(false);
    }
    *slot = None;
    let Ok(p) = state.project(id) else {
        return Ok(false);
    };
    let Some(next) = build_watcher(&p, std::sync::Arc::new(emit)) else {
        return Ok(false);
    };
    if !selected() || state.project(id).is_err() {
        return Ok(false);
    }
    *slot = Some(next);
    Ok(true)
}

fn build_watcher(p: &Project, emit: EmitWatch) -> Option<ActiveWatch> {
    let event_id = p.id.clone();
    let fault = emit.clone();
    let changes_emitter = emit.clone();
    let (changed, changes) = std::sync::mpsc::sync_channel(1);
    let fault_id = p.id.clone();
    let Ok(mut watcher) = notify::recommended_watcher(move |e: notify::Result<notify::Event>| {
        if e.is_err() || e.as_ref().is_ok_and(|event| event.need_rescan()) {
            fault("watch-degraded", &fault_id);
        }
        if e.is_ok_and(|event| !event.kind.is_access()) {
            let _ = changed.try_send(());
        }
    }) else {
        return None;
    };
    let mode = watch_paths(&mut watcher, p)?;
    std::thread::spawn(move || {
        while changes.recv().is_ok() {
            std::thread::sleep(Duration::from_millis(130));
            if matches!(
                changes.try_recv(),
                Err(std::sync::mpsc::TryRecvError::Disconnected)
            ) {
                break;
            }
            changes_emitter("workspace-changed", &event_id);
        }
    });
    Some(ActiveWatch {
        _watcher: watcher,
        project_id: p.id.clone(),
        recursive: matches!(mode, RecursiveMode::Recursive),
        emit,
    })
}

#[tauri::command]
pub fn project_remove(state: State<App>, project_id: String) -> Result<Settings> {
    let project = state.registered_project(&project_id)?;
    let _write = workbench::lock_registration(&state, &project)?;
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
    state.agent_preview.lock().unwrap().take();
    state.scanned_children.lock().unwrap().remove(&project_id);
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

#[tauri::command]
pub fn project_rename_group(state: State<App>, from: String, to: String) -> Result<Settings> {
    state.update(|s| {
        s.rename_group(&from, &to)?;
        Ok(s.clone())
    })
}

#[tauri::command]
pub fn project_update_meta(
    state: State<App>,
    project_id: String,
    pinned: Option<bool>,
    group: Option<String>,
) -> Result<Settings> {
    state.update(|s| {
        s.set_project_meta(&project_id, pinned, group)?;
        Ok(s.clone())
    })
}

fn watch_paths(watcher: &mut notify::RecommendedWatcher, p: &Project) -> Option<RecursiveMode> {
    if !p.path.is_dir() {
        return None;
    }
    let mut paths = HashSet::from([p.path.clone()]);
    let mut mode = RecursiveMode::NonRecursive;
    let mut complete = true;
    let git_marker = p.path.join(".git").try_exists().unwrap_or(true);
    if p.git_expected && !git_marker {
        return None;
    }
    for option in ["--absolute-git-dir", "--git-common-dir"] {
        if let Ok(path) = git::read_at(&p.path, &["rev-parse", option]) {
            mode = RecursiveMode::Recursive;
            if let Ok(path) = p.path.join(path).canonicalize() {
                paths.insert(path);
            } else {
                complete = false;
            }
        } else if git_marker {
            complete = false;
        }
    }
    for path in paths {
        if watcher.watch(&path, mode).is_err() {
            complete = false;
        }
    }
    complete.then_some(mode)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn watcher_can_retry_after_a_missing_directory_returns() {
        let dir = tempfile::tempdir().unwrap();
        let p = Project {
            git_expected: true,
            path: dir.path().join("work"),
            id: "test".into(),
            name: "test".into(),
        };
        let mut watcher =
            notify::recommended_watcher(|_: notify::Result<notify::Event>| {}).unwrap();
        assert!(watch_paths(&mut watcher, &p).is_none());
        std::fs::create_dir(&p.path).unwrap();
        git::read_at(&p.path, &["init", "-q", "-b", "main"]).unwrap();
        assert!(matches!(
            watch_paths(&mut watcher, &p),
            Some(RecursiveMode::Recursive)
        ));
    }

    #[test]
    fn missing_selection_recovers_with_real_events_and_stale_retries_cannot_steal_the_watcher() {
        use std::{fs, sync::mpsc, thread};
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().canonicalize().unwrap();
        let state = App {
            root: root.join("config"),
            ..Default::default()
        };
        let make = |name: &str| {
            let path = root.join(name);
            fs::create_dir(&path).unwrap();
            git::read_at(&path, &["init", "-q", "-b", "main"]).unwrap();
            state.update(|s| Ok(s.register(path))).unwrap()
        };
        let a = make("a");
        let b = make("b");
        let (tx, rx) = mpsc::channel();
        let watch = |p: &Project, select| {
            let tx = tx.clone();
            watch_project(&state, &p.id, select, move |event, id| {
                if event == "workspace-changed" {
                    let _ = tx.send(id.to_owned());
                }
            })
            .unwrap()
        };
        let saved = || {
            workspace::load::<Settings>(&state.root.join("settings.json"))
                .unwrap()
                .selected
        };
        let marker = b.path.join(".git");
        let moved = root.join("missing");
        for attempt in ["manual", "timer"] {
            assert!(watch(&a, true));
            fs::rename(&marker, &moved).unwrap();
            assert!(!watch(&b, true));
            assert_eq!(saved().as_deref(), Some(b.id.as_str()));
            assert!(state.watcher.lock().unwrap().is_none());
            assert!(!watch(&b, false));
            fs::rename(&moved, &marker).unwrap();
            if attempt == "timer" {
                thread::sleep(Duration::from_secs(15));
            }
            assert!(watch(&b, false));
            assert!(!watch(&a, false));
            assert_eq!(saved().as_deref(), Some(b.id.as_str()));
            assert_eq!(
                git::status(&state.project(&b.id).unwrap()).unwrap().kind,
                "git"
            );
            thread::sleep(Duration::from_millis(350));
            while rx.try_recv().is_ok() {}
            fs::write(a.path.join(attempt), "不应触发").unwrap();
            assert!(rx.recv_timeout(Duration::from_millis(700)).is_err());
            fs::write(b.path.join(attempt), "应触发").unwrap();
            assert_eq!(rx.recv_timeout(Duration::from_secs(5)).unwrap(), b.id);
        }
    }

    #[test]
    fn folder_conversion_upgrades_deep_events_without_reselection() {
        use std::{fs, sync::mpsc, thread};
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().canonicalize().unwrap();
        let state = App {
            root: root.join("config"),
            ..Default::default()
        };
        let path = root.join("A");
        let nested = path.join("sub/deep");
        fs::create_dir_all(&nested).unwrap();
        let project = state.update(|s| Ok(s.register(path.clone()))).unwrap();
        let (tx, rx) = mpsc::channel();
        assert!(watch_project(&state, &project.id, true, move |event, id| {
            if event == "workspace-changed" {
                let _ = tx.send(id.to_owned());
            }
        })
        .unwrap());
        assert_eq!(
            state.read_summary(&project, &HashMap::new()).unwrap().kind,
            "folder"
        );
        git::read_at(&path, &["init", "-q", "-b", "main"]).unwrap();
        assert_eq!(
            state.read_summary(&project, &HashMap::new()).unwrap().kind,
            "git"
        );
        thread::sleep(Duration::from_millis(850));
        while rx.try_recv().is_ok() {}
        fs::write(nested.join("after-init"), "new").unwrap();
        assert_eq!(rx.recv_timeout(Duration::from_secs(3)).unwrap(), project.id);
        let status = git::status(&state.project(&project.id).unwrap()).unwrap();
        assert!(status.files.iter().any(|c| c.path == "sub/deep/after-init"));
    }

    #[test]
    fn a_late_conversion_cannot_replace_the_new_selection_or_emit_an_upgrade_for_it() {
        use std::{fs, sync::mpsc, thread};
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().canonicalize().unwrap();
        let state = App {
            root: root.join("config"),
            ..Default::default()
        };
        let add = |name: &str| {
            let path = root.join(name);
            fs::create_dir_all(path.join("sub/deep")).unwrap();
            state.update(|s| Ok(s.register(path))).unwrap()
        };
        let a = add("A");
        let b = add("B");
        let (tx, rx) = mpsc::channel();
        let select = |p: &Project| {
            let tx = tx.clone();
            watch_project(&state, &p.id, true, move |event, id| {
                let _ = tx.send((event.to_owned(), id.to_owned()));
            })
            .unwrap()
        };
        assert!(select(&a));
        git::read_at(&a.path, &["init", "-q", "-b", "main"]).unwrap();
        let late = git::status(&a).unwrap();
        assert!(select(&b));
        state.observe_kind(&a, &late.kind).unwrap();
        upgrade_watcher(&state, &a.id);
        {
            let slot = state.watcher.lock().unwrap();
            let watch = slot.as_ref().unwrap();
            assert_eq!(watch.project_id, b.id);
            assert!(!watch.recursive);
        }
        git::read_at(&b.path, &["init", "-q", "-b", "main"]).unwrap();
        state
            .observe_kind(&b, &git::status(&b).unwrap().kind)
            .unwrap();
        assert!(state.watcher.lock().unwrap().as_ref().unwrap().recursive);
        thread::sleep(Duration::from_millis(500));
        while rx.try_recv().is_ok() {}
        state.observe_kind(&a, "git").unwrap();
        state.observe_kind(&b, "git").unwrap();
        fs::write(a.path.join("sub/deep/inactive"), "a").unwrap();
        assert!(rx.recv_timeout(Duration::from_millis(750)).is_err());
        fs::write(b.path.join("sub/deep/selected"), "b").unwrap();
        assert_eq!(
            rx.recv_timeout(Duration::from_secs(4)).unwrap(),
            ("workspace-changed".into(), b.id.clone())
        );
        assert_eq!(
            state.settings.lock().unwrap().selected.as_deref(),
            Some(b.id.as_str())
        );
    }

    #[test]
    fn damaged_index_blocks_both_direct_and_child_registration_without_changing_files(){
        let dir=tempfile::tempdir().unwrap();
        let root=dir.path().canonicalize().unwrap();
        let state=App{root:root.join("config"),..Default::default()};
        let group=root.join("group");
        let path=group.join("repo");
        std::fs::create_dir_all(&path).unwrap();
        git::read_at(&path,&["init","-q","-b","main"]).unwrap();
        let parent=open_project(&state,group.clone()).unwrap();
        let scan=workspace::scan_children(&group).unwrap();
        let scan_id=state.scanned_children.lock().unwrap().begin(&parent.id);
        state.scanned_children.lock().unwrap().publish(&parent.id,&scan_id,scan.identities).unwrap();
        let index=path.join(".git/index");
        std::fs::write(&index,b"broken index").unwrap();
        let before=std::fs::read(state.root.join("settings.json")).unwrap();
        for result in [open_project(&state,path.clone()),open_child(&state,&parent.id,std::path::Path::new("repo"),&scan_id)]{
            assert!(result.err().unwrap().contains("工作区索引"));
        }
        assert_eq!(std::fs::read(&index).unwrap(),b"broken index");
        assert_eq!(std::fs::read(state.root.join("settings.json")).unwrap(),before);
        assert_eq!(state.settings.lock().unwrap().projects.len(),1);
    }
}
