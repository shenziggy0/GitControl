#[cfg(test)]
mod acceptance;
mod agent;
mod app;
mod commands;
mod dashboard;
mod desktop;
mod discovery;
mod git;
mod operations;
mod repository_identity;
mod revisions;
mod snapshots;
mod terminal;
mod workbench;
mod workspace;

pub(crate) use app::{background, App, Result};
pub(crate) use serde::{Deserialize, Serialize};
pub(crate) use serde_json::{json, Value};
pub(crate) use std::{
    collections::{HashMap, HashSet},
    path::{Path, PathBuf},
    sync::Mutex,
    time::Duration,
};
pub(crate) use tauri::{AppHandle, Emitter, Manager, State};
pub(crate) use tauri_plugin_dialog::DialogExt;
pub(crate) use workspace::{Project, Settings};
use std::sync::atomic::AtomicU64;

// WebKit versions shipped with supported macOS releases may lack the transparency media query.
#[cfg(target_os = "macos")]
#[tauri::command]
fn prefers_solid_surfaces() -> bool {
    objc2_app_kit::NSWorkspace::sharedWorkspace().accessibilityDisplayShouldReduceTransparency()
}

fn main() {
    let default_root = std::env::var_os("GITCONTROL_DATA_DIR").map(PathBuf::from);
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if window.label() == "main"
                    && window.app_handle().tray_by_id("workspace").is_some()
                    && window.hide().is_ok()
                {
                    api.prevent_close();
                }
            }
        })
        .setup(move |app| {
            let root = default_root.clone().unwrap_or(app.path().app_data_dir()?);
            let mut settings:Settings =
                workspace::load(&root.join("settings.json")).map_err(std::io::Error::other)?;
            settings.learn_repository_kinds();
            let remotes = workspace::load(&root.join("remotes.json")).unwrap_or_default();
            let journal =
                workspace::load(&root.join("commits.json")).map_err(std::io::Error::other)?;
            app.manage(App {
                root,
                settings: Mutex::new(settings),
                remotes: Mutex::new(remotes),
                history: Mutex::default(),
                checking: Mutex::default(),
                watcher: Mutex::default(),
                discovery: Mutex::default(),
                scanned_children: Mutex::default(),
                terminal: Mutex::default(),
                agents: Mutex::default(),
                sessions: Mutex::default(),
                installed_agents: Mutex::default(),
                agent_preview: Mutex::default(),
                agent_generation: AtomicU64::default(),
                journal: Mutex::new(journal),
                writes: Mutex::default(),
                push_previews: Mutex::default(),
            });
            if let Err(error) = desktop::install(app.handle()) {
                eprintln!("菜单栏不可用：{error}");
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            #[cfg(target_os = "macos")]
            prefers_solid_surfaces,
            desktop::global_search,
            desktop::desktop_status,
            commands::project::project_list,
            discovery::discover_projects,
            discovery::register_projects,
            commands::project::project_open,
            commands::project::project_scan_children,
            commands::project::project_open_child,
            commands::project::project_select,
            commands::project::project_watch,
            commands::project::project_remove,
            commands::project::project_restore,
            commands::project::project_update_meta,
            commands::project::project_rename_group,
            commands::repo::repo_status,
            dashboard::project_insights,
            dashboard::activity_log,
            dashboard::project_launch,
            dashboard::github_items,
            dashboard::github_open,
            dashboard::export_markdown,
            revisions::file_history,
            revisions::revision_file,
            revisions::compare_revisions,
            operations::repo_operations,
            operations::operation_preview,
            operations::operation_apply,
            commands::repo::repo_compare,
            commands::repo::remote_refresh,
            commands::repo::repo_history,
            commands::repo::repo_history_page,
            commands::repo::repo_detail,
            commands::repo::repo_patch,
            commands::terminal::terminal_open,
            commands::terminal::terminal_write,
            commands::terminal::terminal_resize,
            commands::terminal::terminal_close,
            commands::agent::agent_list,
            commands::agent::agent_select,
            commands::terminal::agent_login_open,
            commands::terminal::agent_terminal_open,
            commands::agent::agent_prepare,
            commands::agent::agent_discard_preview,
            commands::agent::agent_send,
            commands::agent::agent_cancel,
            workbench::repo_commit_selected,
            workbench::repo_commit_summary,
            workbench::repo_commit_outcome,
            workbench::project_child_summary,
            workbench::workspace_search,
            workbench::repo_sync_preview,
            workbench::repo_push,
            workbench::repo_line_origin,
            workbench::snapshot_list,
            workbench::snapshot_create,
            workbench::snapshot_delete,
            workbench::snapshot_preview,
            workbench::snapshot_restore_file
        ])
        .build(tauri::generate_context!())
        .expect("无法启动 GitControl")
        .run(|app, event| {
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Reopen {
                has_visible_windows: false,
                ..
            } = event
            {
                if let Some(main) = app.get_webview_window("main") {
                    let _ = main.show();
                    let _ = main.set_focus();
                }
            }
            if matches!(event, tauri::RunEvent::ExitRequested { .. }) {
                let state = app.state::<App>();
                state.terminal.lock().unwrap().clear();
                for request in state.agents.lock().unwrap().values() {
                    agent::stop(&request.pid);
                }
            }
        });
}
