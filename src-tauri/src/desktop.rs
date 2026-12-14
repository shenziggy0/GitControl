use super::*;
use tauri::{
    menu::{Menu, MenuItem},
    tray::TrayIconBuilder,
};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

const HOTKEY: &str = "CommandOrControl+Alt+G";
fn reveal(app: &AppHandle, action: &str) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
        let _ = window.emit("desktop-action", action);
    }
}

pub fn install(app: &AppHandle) -> tauri::Result<()> {
    let make = |id: &str, label: &str| MenuItem::with_id(app, id, label, true, None::<&str>);
    let overview = make("gc-overview", "仓库总览")?;
    let search = make("gc-search", "快速搜索")?;
    let changes = make("gc-changed", "有改动的仓库")?;
    let exit = make("gc-exit", "退出 GitControl")?;
    let menu = Menu::with_items(app, &[&overview, &changes, &search, &exit])?;
    TrayIconBuilder::with_id("workspace")
        .icon(tauri::image::Image::from_bytes(include_bytes!(
            "../../src/ui/assets/brand-mark.png"
        ))?)
        .tooltip("GitControl")
        .menu(&menu)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "gc-exit" => app.exit(0),
            id @ ("gc-overview" | "gc-changed" | "gc-search") => reveal(app, id),
            _ => (),
        })
        .build(app)?;
    Ok(())
}

#[tauri::command]
pub fn desktop_status(
    app: AppHandle,
    changed: usize,
    failed: usize,
    names: Vec<String>,
) -> Result<()> {
    if let Some(tray) = app.tray_by_id("workspace") {
        let label = if failed > 0 {
            format!("{changed} · ?")
        } else {
            changed.to_string()
        };
        let mut text = format!("GitControl · {changed} 个仓库有改动，{failed} 个项目读取失败");
        for name in names.iter().take(8) {
            text.push('\n');
            text.extend(name.chars().filter(|c| !c.is_control()).take(48));
        }
        tray.set_tooltip(Some(text)).map_err(|e| e.to_string())?;
        tray.set_title(Some(label)).map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub fn global_search(app: AppHandle, enabled: bool) -> Result<()> {
    let manager = app.global_shortcut();
    if enabled && !manager.is_registered(HOTKEY) {
        manager
            .on_shortcut(HOTKEY, |app, _, event| {
                if event.state == ShortcutState::Pressed {
                    reveal(app, "gc-search")
                }
            })
            .map_err(|e| format!("快捷键注册失败，可能已被占用。{e}"))?;
    } else if !enabled && manager.is_registered(HOTKEY) {
        manager.unregister(HOTKEY).map_err(|e| e.to_string())?;
    }
    Ok(())
}
