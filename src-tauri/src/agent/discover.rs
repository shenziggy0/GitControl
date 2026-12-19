use super::{Installed, Kind};
use crate::git;
use std::{
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    thread,
};

pub type Running = Arc<Mutex<Option<u32>>>;

fn scan_dirs() -> Vec<PathBuf> {
    let mut dirs = std::env::split_paths(&git::tool_path())
        .filter(|dir| dir.is_absolute())
        .collect::<Vec<_>>();
    if let Some(home) = std::env::var_os("HOME").map(PathBuf::from) {
        dirs.extend(
            [
                ".bun/bin",
                ".volta/bin",
                ".npm-global/bin",
                ".local/share/pnpm",
                "Library/pnpm",
                ".opencode/bin",
                ".hermes/bin",
                ".local/share/mise/shims",
            ]
            .map(|path| home.join(path)),
        );
        let mut node_versions = std::fs::read_dir(home.join(".nvm/versions/node"))
            .into_iter()
            .flatten()
            .filter_map(|entry| entry.ok())
            .map(|entry| entry.path().join("bin"))
            .collect::<Vec<_>>();
        node_versions.sort_by_cached_key(|path| {
            std::cmp::Reverse(
                path.parent()
                    .and_then(Path::file_name)
                    .and_then(|name| name.to_str())
                    .map(|name| {
                        name.trim_start_matches('v')
                            .split('.')
                            .map(|part| part.parse::<u32>().unwrap_or(0))
                            .collect::<Vec<_>>()
                    })
                    .unwrap_or_default(),
            )
        });
        dirs.extend(node_versions);
    }
    dirs
}

pub fn cli_path(executable: &Path) -> std::ffi::OsString {
    std::env::join_paths(
        executable
            .parent()
            .into_iter()
            .map(Path::to_path_buf)
            .chain(scan_dirs()),
    )
    .unwrap_or_else(|_| git::tool_path())
}

pub fn discover() -> Vec<Installed> {
    let dirs = scan_dirs();
    thread::scope(|scope| {
        let dirs = &dirs;
        Kind::ALL
            .map(|kind| scope.spawn(move || kind.detect(dirs)))
            .into_iter()
            .filter_map(|worker| worker.join().unwrap())
            .collect()
    })
}

pub fn stop(running: &Running) {
    if let Ok(pid) = running.lock() {
        if let Some(pid) = *pid {
            unsafe {
                libc::kill(-(pid as i32), libc::SIGTERM);
            }
        }
    }
}
