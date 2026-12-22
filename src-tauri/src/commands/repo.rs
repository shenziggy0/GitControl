use crate::{
    app::{background, App, Result},
    git, workspace,
};
use serde_json::Value;
use std::path::Path;
use tauri::{ipc::Channel, AppHandle, Manager, State};

#[tauri::command]
pub async fn repo_status(state: State<'_, App>, project_id: String) -> Result<git::Status> {
    let result = match state.project(&project_id) {
        Ok(p) => {
            let current = p.clone();
            background(move || git::status(&p))
                .await
                .and_then(|status| {
                    state.observe_kind(&current, &status.kind)?;
                    Ok(status)
                })
        }
        Err(error) => Err(error),
    };
    if !matches!(&result,Ok(status) if status.kind=="folder") {
        state.scanned_children.lock().unwrap().remove(&project_id);
    }
    result
}

#[tauri::command]
pub async fn repo_compare(
    state: State<'_, App>,
    project_id: String,
    pairs: Vec<(String, String)>,
) -> Result<Vec<Option<Vec<u32>>>> {
    let p = state.project(&project_id)?;
    background(move || {
        Ok(pairs
            .iter()
            .map(|(a, b)| git::divergence(&p, a, b))
            .collect())
    })
    .await
}

#[tauri::command]
pub async fn remote_refresh(
    app: AppHandle,
    project_id: String,
    name: String,
    events: Channel<git::Remote>,
) -> Result<git::Remote> {
    background(move || {
        let state = app.state::<App>();
        let project = state.project(&project_id)?;
        let identity = git::remote_identity(&project, &name)?;
        let key = format!("{project_id}/{name}/{identity}");
        if !state.checking.lock().unwrap().insert(key.clone()) {
            return Err("该远端正在刷新。".into());
        }
        let result = (|| {
            let cache_path = state.root.join("remotes.json");
            let known = state.remotes.lock().unwrap().get(&key).cloned();
            match git::verify_remote(&project, &name) {
                Ok(mut remote) => {
                    let _ = events.send(remote.clone());
                    git::hydrate_remote(&project, &mut remote);
                    if git::remote_identity(&project, &name)? != identity {
                        return Err("远端地址已改变，请刷新。".into());
                    }
                    let mut cache = state.remotes.lock().unwrap();
                    cache.insert(key.clone(), remote.clone());
                    if let Err(e) = workspace::save(&cache_path, &*cache) {
                        eprintln!("{e}");
                    }
                    Ok(remote)
                }
                Err(error) => {
                    let mut cached = known.unwrap_or(git::Remote {
                        name,
                        timestamp: 0,
                        refs: Vec::new(),
                        error: None,
                        history_error: None,
                    });
                    cached.error = Some(error);
                    Ok(cached)
                }
            }
        })();
        state.checking.lock().unwrap().remove(&key);
        result
    })
    .await
}

#[tauri::command]
pub async fn repo_history(
    state: State<'_, App>,
    project_id: String,
    tips: Vec<String>,
) -> Result<Vec<git::Commit>> {
    let p = state.project(&project_id)?;
    background(move || git::history(&p, &tips)).await
}
#[tauri::command]
pub async fn repo_detail(
    state: State<'_, App>,
    project_id: String,
    oid: String,
) -> Result<Vec<std::collections::BTreeMap<&'static str, String>>> {
    let p = state.project(&project_id)?;
    background(move || git::commit_files(&p, &oid)).await
}
#[tauri::command]
pub async fn repo_patch(
    state: State<'_, App>,
    project_id: String,
    oid: Option<String>,
    path: String,
    group: String,
    structured: Option<bool>,
    stamp: Option<String>,
) -> Result<Value> {
    let p = state.project(&project_id)?;
    if path.is_empty()
        || Path::new(&path).components().any(|part| {
            matches!(
                part,
                std::path::Component::ParentDir
                    | std::path::Component::RootDir
                    | std::path::Component::Prefix(_)
            )
        })
    {
        return Err("无效文件路径。".into());
    }
    background(move || {
        if structured.unwrap_or(false) {
            let old = if oid.is_none() {
                let status = git::status(&p)?;
                let file = status
                    .files
                    .iter()
                    .find(|c| {
                        c.path == path
                            && c.group == group
                            && stamp.as_ref().is_none_or(|stamp| stamp == &c.stamp)
                    })
                    .ok_or("文件状态已变化，请刷新。")?;
                file.old.clone()
            } else {
                None
            };
            return serde_json::to_value(git::diff_preview(
                &p,
                oid.as_deref(),
                &path,
                &group,
                old.as_deref(),
            )?)
            .map_err(|e| e.to_string());
        }
        if oid.is_none()
            && !git::status(&p)?
                .files
                .iter()
                .any(|c| c.path == path && c.group == group)
        {
            return Err("文件状态已变化，请刷新。".into());
        }
        git::patch(&p, oid.as_deref(), &path, &group).map(Value::String)
    })
    .await
}
