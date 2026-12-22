use crate::{
    background,
    repository_identity::{IndexState, RefFormat, RefState, RepositoryIdentity},
    workspace::{Project, Settings},
    App, AppHandle, Manager, Result, Serialize,
};
use std::{
    collections::HashSet,
    fs,
    path::{Path, PathBuf},
};
use tauri_plugin_dialog::DialogExt;

const MAX_DEPTH: usize = 5;
const MAX_DIRS: usize = 5000;

#[derive(Clone, Serialize)]
struct Candidate {
    relative: PathBuf,
    kind: &'static str,
    registered: bool,
    selectable: bool,
    #[serde(skip)]
    identity: Option<RepositoryIdentity>,
    #[serde(skip)]
    head: Vec<u8>,
    #[serde(skip)]
    reference: Option<RefState>,
    #[serde(skip)]
    index:Option<IndexState>,
}

#[derive(Clone, Serialize)]
pub(crate) struct Discovery {
    token: String,
    root: PathBuf,
    items: Vec<Candidate>,
    unreadable: usize,
    skipped: usize,
    limited: bool,
}

fn excluded(name: &str) -> bool {
    name.starts_with('.')
        || matches!(
            name.to_ascii_lowercase().as_str(),
            "node_modules"
                | "target"
                | "dist"
                | "build"
                | "out"
                | "vendor"
                | "data"
                | "uploads"
                | "cache"
                | "logs"
                | "backups"
                | "credentials"
                | "secrets"
                | "venv"
                | "deriveddata"
                | "pods"
                | "__pycache__"
                | "storage"
                | "runtime"
                | "tmp"
        )
}

fn marker(path: &Path) -> Result<Option<&'static str>> {
    match fs::symlink_metadata(path.join(".git")) {
        Ok(meta) if meta.is_dir() => Ok(Some("Git 仓库")),
        Ok(meta) if meta.is_file() => Ok(Some("Git 工作树或子模块")),
        Ok(_) => Err("不支持的 Git 标记。".into()),
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(err) => Err(err.to_string()),
    }
}

// Resolve HEAD at preview time so a later switch to another valid commit is detectable.
fn discover(root: PathBuf, settings: &Settings) -> Result<Discovery> {
    let root = root.canonicalize().map_err(|e| e.to_string())?;
    let mut scan = Discovery {
        root: root.clone(),
        token: uuid::Uuid::new_v4().to_string(),
        items: Vec::new(),
        unreadable: 0,
        skipped: 0,
        limited: false,
    };
    let mut todo = vec![(root.clone(), 0)];
    let mut visited = 0;
    while let Some((path, depth)) = todo.pop() {
        if visited >= MAX_DIRS {
            scan.limited = true;
            break;
        }
        visited += 1;
        let relative = path.strip_prefix(&root).unwrap();
        let relative = if depth == 0 {
            PathBuf::from(".")
        } else {
            relative.to_owned()
        };
        let registered = settings.projects.iter().any(|p| p.path == path);
        match marker(&path) {
            Ok(Some(kind)) => {
                let Ok((id, head)) = RepositoryIdentity::snapshot(&path) else {
                    scan.unreadable += 1;
                    continue;
                };
                let Ok(reference)=RefFormat::read(&path)
                    .and_then(|format|id.ref_state(&path,&head,resolved_commit(&path),format)) else {
                    scan.unreadable += 1;
                    continue;
                };
                scan.items.push(Candidate {
                    reference: Some(reference),
                    index:IndexState::capture(&path,&id).ok(),
                    relative,
                    kind,
                    registered,
                    selectable: !registered,
                    identity: Some(id),
                    head,
                });
                continue;
            }
            Err(_) => {
                scan.unreadable += 1;
                continue;
            }
            Ok(None) => {}
        }
        let entries = match fs::read_dir(&path) {
            Ok(entries) => entries,
            Err(err) if depth == 0 => return Err(err.to_string()),
            Err(_) => {
                scan.unreadable += 1;
                continue;
            }
        };
        let mut project = false;
        for item in entries {
            let Ok((entry, kind)) = item.and_then(|e| Ok((e.file_name(), e.file_type()?))) else {
                scan.unreadable += 1;
                continue;
            };
            let Some(name) = entry.to_str() else {
                scan.unreadable += 1;
                continue;
            };
            if kind.is_symlink() {
                scan.skipped += 1;
                continue;
            }
            if kind.is_file()
                && (matches!(
                    name,
                    "package.json"
                        | "Cargo.toml"
                        | "pom.xml"
                        | "go.mod"
                        | "pyproject.toml"
                        | "build.gradle"
                        | "build.gradle.kts"
                        | "Package.swift"
                        | "pubspec.yaml"
                ) || name.ends_with(".csproj")
                    || name.ends_with(".iml"))
            {
                project = true;
            }
            if !kind.is_dir() {
                continue;
            }
            if excluded(name) {
                scan.skipped += 1;
                continue;
            }
            if name.ends_with(".xcodeproj") {
                project = true;
                continue;
            }
            if depth >= MAX_DEPTH || visited + todo.len() >= MAX_DIRS {
                scan.limited = true;
                continue;
            }
            todo.push((path.join(name), depth + 1));
        }
        if project {
            scan.items.push(Candidate {
                relative,
                kind: "工程标记 · 未发现 Git",
                registered,
                selectable: false,
                identity: None,
                reference: None,
                index:None,
                head: Vec::new(),
            });
        }
    }
    scan.items.sort_by(|a, b| a.relative.cmp(&b.relative));
    Ok(scan)
}

// A valid detached HEAD must resolve to a commit. A new repository may have an unborn branch.
fn resolved_commit(path: &Path) -> Option<String> {
    crate::git::read_at(path, &["rev-parse", "--verify", "HEAD^{commit}"]).ok()
}

fn validate_head(path: &Path, reference: &RefState) -> Result<()> {
    use crate::git::read_at;
    if RefFormat::read(path)?!=reference.format{return Err("引用存储格式已变化，请重新发现。".into());}
    let current = resolved_commit(path);
    if current != reference.commit {
        return Err("HEAD 指向的提交已变化或不可读取，请重新发现。".into());
    }
    if current.is_some() {
        return Ok(());
    }
    let branch =
        read_at(path, &["symbolic-ref", "-q", "HEAD"]).map_err(|_| "HEAD 不能解析为提交。")?;
    if branch.starts_with("refs/heads/") && read_at(path,&["check-ref-format",&branch]).is_ok(){
        // Determine whether HEAD is unborn without touching the live split index.
        let tmp=tempfile::tempdir().map_err(|e|e.to_string())?;
        let mut cmd=crate::git::git_cmd(path);
        cmd.env("GIT_INDEX_FILE",tmp.path().join("absent"))
            .args(["--no-optional-locks","-c","core.fsmonitor=false","status","--porcelain=v2",
                    "--branch","--untracked-files=no","--ignore-submodules=all"]);
        if crate::git::output(cmd,15)?.lines().any(|line|line=="# branch.oid (initial)"){
            return Ok(());
        }
    }
    Err("HEAD 无效，请检查仓库后重新发现。".into())
}

fn resolve(scan: &Discovery, token: &str, indices: &[usize]) -> Result<Vec<PathBuf>> {
    let stale = || "选择已失效或目录已变化，请重新发现项目。".to_string();
    if scan.token != token || indices.is_empty() || indices.len() > scan.items.len() {
        return Err(stale());
    }
    let mut seen = HashSet::new();
    indices
        .iter()
        .map(|&index| {
            let item = scan
                .items
                .get(index)
                .filter(|c| c.selectable)
                .ok_or_else(stale)?;
            let path = if item.relative == Path::new(".") {
                scan.root.clone()
            } else {
                scan.root.join(&item.relative)
            };
            item.identity.as_ref().ok_or_else(stale)?.verify(&path)?;
            if !seen.insert(index)
                || marker(&path)? != Some(item.kind)
                || crate::workspace::worktree_root(&path)?.as_ref() != Some(&path)
            {
                return Err(stale());
            }
            item.index.as_ref().ok_or_else(||format!("{} 的工作区索引不可读取，已停止登记。",path.display()))?
                .check(&path,item.identity.as_ref().ok_or_else(stale)?)?;
            validate_head(&path, item.reference.as_ref().ok_or_else(stale)?)?;
            item.identity.as_ref().ok_or_else(stale)?.verify(&path)?;
            Ok(path)
        })
        .collect::<Result<Vec<_>>>()
        .and_then(|paths| {
            verify_snapshots(scan, indices, &paths)?;
            Ok(paths)
        })
}

fn verify_batch(scan: &Discovery, indices: &[usize], paths: &[PathBuf]) -> Result<()> {
    verify_snapshots(scan, indices, paths)?;
    // Re-resolve each target after staging settings, then check earlier refs and object
    // storage again. External writers can still race the last read and the settings rename.
    for (&index, path) in indices.iter().zip(paths) {
        let candidate=&scan.items[index];
        candidate.index.as_ref().ok_or("工作区索引不可读取。")?
            .check(path,candidate.identity.as_ref().ok_or("仓库身份已失效。")?)?;
        validate_head(
            path,
            scan.items[index]
                .reference
                .as_ref()
                .ok_or("请重新发现项目。")?,
        )?;
    }
    verify_snapshots(scan, indices, paths)
}

fn verify_snapshots(scan: &Discovery, indices: &[usize], paths: &[PathBuf]) -> Result<()> {
    if indices.len() != paths.len() {
        return Err("登记列表已变化。".into());
    }
    for (&index, path) in indices.iter().zip(paths) {
        let item = scan.items.get(index).ok_or("请重新发现项目。")?;
        let (identity, head) = RepositoryIdentity::snapshot(path)?;
        let reference = item.reference.as_ref().ok_or("请重新发现项目。")?;
        item.index.as_ref().ok_or("工作区索引不可读取。")?.verify(path,&identity)?;
        if item.identity.as_ref() != Some(&identity)
            || item.head != head
            || reference != &identity.ref_state(path, &head, reference.commit.clone(),reference.format)?
        {
            return Err("仓库或 HEAD 已变化，未登记任何项目。请重新发现。".into());
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn discover_projects(app: AppHandle) -> Result<Option<Discovery>> {
    background(move || {
        let Some(folder) = app
            .dialog()
            .file()
            .set_title("选择开发目录，仅预览")
            .blocking_pick_folder()
        else {
            return Ok(None);
        };
        let state = app.state::<App>();
        let settings = state.settings.lock().unwrap().clone();
        let scan = discover(folder.into_path().map_err(|e| e.to_string())?, &settings)?;
        *state.discovery.lock().unwrap() = Some(scan.clone());
        Ok(Some(scan))
    })
    .await
}

#[tauri::command]
pub async fn register_projects(
    app: AppHandle,
    token: String,
    indices: Vec<usize>,
) -> Result<Vec<Project>> {
    background(move || register_batch(&app.state::<App>(), &token, &indices)).await
}

fn register_batch(state: &App, token: &str, indices: &[usize]) -> Result<Vec<Project>> {
    let mut preview = state.discovery.lock().unwrap();
    let scan = preview.as_ref().ok_or("请先选择开发目录。")?;
    let paths = resolve(scan, token, indices)?;
    let projects = state.update_checked(
        |settings| {
            if settings.projects.iter().any(|p| paths.contains(&p.path)) {
                return Err("项目列表已变化，请重新发现。".into());
            }
            paths
                .iter()
                .zip(indices)
                .map(|(path, &index)| {
                    let identity = scan.items[index]
                        .identity
                        .clone()
                        .ok_or("仓库身份失效，请重新发现。")?;
                    settings.register_verified(path.clone(), identity)
                })
                .collect::<Result<Vec<_>>>()
        },
        || verify_batch(scan, indices, &paths),
    )?;
    *preview = None;
    Ok(projects)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::git;
    use std::os::unix::fs::symlink;

    fn repo(path: &Path) {
        fs::create_dir_all(path).unwrap();
        git::read_at(path, &["init", "-q", "-b", "main"]).unwrap();
    }

    #[test]
    fn preview_is_read_only_and_excludes_data_and_nested_repos() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().canonicalize().unwrap();
        for name in [
            "existing",
            "suite/team/仓库",
            "existing/sub",
            "uploads/cache",
            "data/demo",
            "node_modules/package",
        ] {
            repo(&root.join(name));
        }
        fs::create_dir_all(root.join("app/Example.xcodeproj")).unwrap();
        symlink(root.join("suite"), root.join("alias")).unwrap();
        let mut settings = Settings::default();
        let existing = settings.register(root.join("existing"));
        settings.selected = Some(existing.id.clone());
        let scan = discover(root.clone(), &settings).unwrap();
        assert_eq!(scan.items.len(), 3);
        assert_eq!(scan.skipped, 4);
        assert!(!scan.items[0].selectable);
        assert!(scan.items[1].registered);
        assert_eq!(settings.projects.len(), 1);
        assert!(resolve(&scan, &scan.token, &[1]).is_err());
        assert!(resolve(&scan, "expired", &[2]).is_err());
        assert!(resolve(&scan, &scan.token, &[2, 2]).is_err());
        let selected = resolve(&scan, &scan.token, &[2]).unwrap();
        assert_eq!(selected, vec![root.join("suite/team/仓库")]);
        for path in selected {
            settings.register(path);
        }
        assert_eq!(settings.projects.len(), 2);
        assert_eq!(settings.selected, Some(existing.id));
        assert!(!discover(root, &settings)
            .unwrap()
            .items
            .iter()
            .any(|c| c.selectable));
    }

    #[test]
    fn stale_selection_rejects_the_whole_batch() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().canonicalize().unwrap();
        repo(&root.join("a"));
        repo(&root.join("b"));
        repo(&root.join("1/2/3/4/5/6"));
        let scan = discover(root.clone(), &Settings::default()).unwrap();
        assert!(scan.limited);
        assert_eq!(scan.items.len(), 2);
        assert!(resolve(&scan, &scan.token, &[0, 1]).is_ok());
        fs::rename(root.join("b"), root.join("moved")).unwrap();
        repo(&root.join("b"));
        assert!(resolve(&scan, &scan.token, &[0, 1]).is_err());
        fs::rename(root.join("b"), root.join("replacement")).unwrap();
        symlink(root.join("moved"), root.join("b")).unwrap();
        assert!(resolve(&scan, &scan.token, &[0, 1]).is_err());
        assert!(resolve(&scan, &scan.token, &[2]).is_err());
    }

    #[test]
    fn replacement_of_git_directory_or_link_target_invalidates_the_preview() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().canonicalize().unwrap();
        let p = root.join("demo");
        repo(&p);
        let scan = discover(root.clone(), &Settings::default()).unwrap();
        let children = crate::workspace::scan_children(&root).unwrap();
        fs::rename(p.join(".git"), root.join("saved-git")).unwrap();
        repo(&p);
        assert!(resolve(&scan, &scan.token, &[0]).is_err());
        assert!(children.identities[Path::new("demo")].verify(&p).is_err());

        let linked = root.join("linked");
        fs::create_dir(&linked).unwrap();
        let private = root.join("private-dir");
        git::read_at(
            &linked,
            &[
                "init",
                "-q",
                "--separate-git-dir",
                private.to_str().unwrap(),
            ],
        )
        .unwrap();
        let before = RepositoryIdentity::read(&linked).unwrap();
        fs::rename(&private, root.join("previous")).unwrap();
        fs::rename(p.join(".git"), &private).unwrap();
        assert!(before.verify(&linked).is_err());
        let before = RepositoryIdentity::read(&linked).unwrap();
        fs::write(
            linked.join(".git"),
            format!("gitdir: {}\n", root.join("previous").display()),
        )
        .unwrap();
        assert!(before.verify(&linked).is_err());
    }

    #[test]
    fn session_binding_survives_normal_ref_updates_and_rejects_another_repo_at_same_path() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().canonicalize().unwrap();
        let p = root.join("project");
        repo(&p);
        let mut settings = Settings::default();
        let item = settings
            .register_verified(p.clone(), RepositoryIdentity::read(&p).unwrap())
            .unwrap();
        git::read_at(&p, &["symbolic-ref", "HEAD", "refs/heads/develop"]).unwrap();
        settings.discovered[&item.id].verify(&p).unwrap();
        let data = serde_json::to_value(&settings).unwrap();
        assert!(data.get("discovered").is_none());
        fs::rename(p.join(".git"), root.join("old")).unwrap();
        repo(&p);
        assert!(settings.discovered[&item.id].verify(&p).is_err());
        assert!(settings
            .register_verified(p.clone(), RepositoryIdentity::read(&p).unwrap())
            .is_err());
        settings.remove(&item.id).unwrap();
        let new = settings
            .register_verified(p.clone(), RepositoryIdentity::read(&p).unwrap())
            .unwrap();
        settings.discovered[&new.id].verify(&p).unwrap();
    }

    #[test]
    fn disappearing_member_between_resolution_and_publish_preserves_existing_settings() {
        use crate::workspace::{save, save_checked};
        use std::sync::Barrier;
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().canonicalize().unwrap();
        let config = root.join("settings.json");
        let mut original = Settings::default();
        repo(&root.join("original"));
        original.selected = Some(original.register(root.join("original")).id);
        save(&config, &original).unwrap();
        let bytes = fs::read(&config).unwrap();
        repo(&root.join("a"));
        repo(&root.join("b"));
        let scan = discover(root.clone(), &original).unwrap();
        let paths = resolve(&scan, &scan.token, &[0, 1]).unwrap();
        let mut next = original.clone();
        for path in &paths {
            next.register(path.clone());
        }
        let written = Barrier::new(2);
        let moved = Barrier::new(2);
        std::thread::scope(|scope| {
            scope.spawn(|| {
                written.wait();
                let result = fs::rename(root.join("a"), root.join("moved"));
                moved.wait();
                result.unwrap();
            });
            let result = save_checked(&config, &next, || {
                written.wait();
                moved.wait();
                verify_batch(&scan, &[0, 1], &paths)
            });
            assert!(result.is_err());
        });
        assert_eq!(fs::read(&config).unwrap(), bytes);
        assert_eq!(original.projects.len(), 1);
        assert!(resolve(&scan, &scan.token, &[0, 1]).is_err());
    }

    #[test]
    fn corrupted_head_during_final_batch_validation_aborts_without_replacing_settings() {
        use crate::workspace::{save, save_checked};
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().canonicalize().unwrap();
        let path = root.join("settings.json");
        let initial = Settings::default();
        save(&path, &initial).unwrap();
        let original = fs::read(&path).unwrap();
        for item in ["a", "b"] {
            repo(&root.join(item));
        }
        let head = root.join("a/.git/HEAD");
        let valid = fs::read(&head).unwrap();
        let scan = discover(root.clone(), &initial).unwrap();
        let paths = resolve(&scan, &scan.token, &[0, 1]).unwrap();
        let mut pending = initial.clone();
        for p in &paths {
            pending.register(p.clone());
        }
        for bad in [
            "broken\n",
            "ref: refs/heads/bad..name\n",
            "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\n",
            "ref: refs/heads/other\n",
        ] {
            fs::write(&head, &valid).unwrap();
            assert!(verify_batch(&scan, &[0, 1], &paths).is_ok());
            let result = save_checked(&path, &pending, || {
                fs::write(&head, bad).unwrap();
                verify_batch(&scan, &[0, 1], &paths)
            });
            assert!(result.is_err());
            assert_eq!(fs::read(&path).unwrap(), original);
        }
        fs::write(&head, "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\n").unwrap();
        let bad = discover(root.clone(), &initial).unwrap();
        assert!(resolve(&bad, &bad.token, &[0, 1]).is_err());
        fs::write(&head, &valid).unwrap();
        assert!(resolve(&scan, &scan.token, &[0, 1]).is_ok());
    }

    fn history(path: &Path) -> String {
        if !path.join(".git").exists() { repo(path); }
        let tree = git::read_at(path, &["write-tree"]).unwrap();
        let commit = git::read_at(
            path,
            &[
                "-c",
                "user.name=测试",
                "-c",
                "user.email=fixture@example.invalid",
                "commit-tree",
                &tree,
                "-m",
                "合成历史",
            ],
        )
        .unwrap();
        git::read_at(path, &["update-ref", "refs/heads/main", &commit]).unwrap();
        commit
    }

    #[test]
    fn fifty_repositories_reject_ref_corruption_without_touching_head_or_settings() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().canonicalize().unwrap();
        let state = App {
            root: root.join("config"),
            ..Default::default()
        };
        let stable = root.join("stable");
        repo(&stable);
        state
            .update(|settings| {
                settings.register(stable);
                Ok(())
            })
            .unwrap();
        let settings_path = state.root.join("settings.json");
        let before = fs::read(&settings_path).unwrap();
        let group = root.join("group");
        let paths: Vec<_> = (0..50).map(|n| group.join(format!("{n:02}"))).collect();
        let commits: Vec<_> = paths.iter().map(|path| history(path)).collect();
        let indices: Vec<_> = (0..50).collect();
        for index in [0, 49, 0] {
            let scan = discover(group.clone(), &state.settings.lock().unwrap()).unwrap();
            let token = scan.token.clone();
            *state.discovery.lock().unwrap() = Some(scan);
            let head = paths[index].join(".git/HEAD");
            let branch = paths[index].join(".git/refs/heads/main");
            let original = fs::read(&head).unwrap();
            std::thread::scope(|scope| {
                let pending = scope.spawn(|| register_batch(&state, &token, &indices));
                std::thread::sleep(std::time::Duration::from_millis(180));
                assert!(!pending.is_finished());
                fs::write(&branch, "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\n").unwrap();
                assert!(pending.join().unwrap().is_err());
            });
            assert_eq!(fs::read(&head).unwrap(), original);
            assert_eq!(state.settings.lock().unwrap().projects.len(), 1);
            assert_eq!(fs::read(&settings_path).unwrap(), before);
            fs::write(&branch, format!("{}\n", commits[index])).unwrap();
        }
        let scan = discover(group, &state.settings.lock().unwrap()).unwrap();
        let token = scan.token.clone();
        *state.discovery.lock().unwrap() = Some(scan);
        assert_eq!(register_batch(&state, &token, &indices).unwrap().len(), 50);
        let saved: Settings = crate::workspace::load(&settings_path).unwrap();
        assert_eq!(saved.projects.len(), 51);
        assert_eq!(state.settings.lock().unwrap().projects.len(), 51);
    }

    #[test]
    fn publication_rechecks_objects_for_packed_refs_detached_heads_and_unborn_branches() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().canonicalize().unwrap();
        let packed = root.join("packed");
        let oid = history(&packed);
        git::read_at(&packed, &["pack-refs", "--all", "--prune"]).unwrap();
        let detached = root.join("detached");
        let other = history(&detached);
        fs::write(detached.join(".git/HEAD"), format!("{other}\n")).unwrap();
        repo(&root.join("empty"));
        let scan = discover(root.clone(), &Settings::default()).unwrap();
        let indices = [0, 1, 2];
        let paths = resolve(&scan, &scan.token, &indices).unwrap();
        verify_batch(&scan, &indices, &paths).unwrap();
        // Removing the object changes neither the HEAD text nor the packed reference file.
        let object = packed.join(".git/objects").join(&oid[..2]).join(&oid[2..]);
        let moved = root.join("object");
        fs::rename(&object, &moved).unwrap();
        assert!(verify_batch(&scan, &indices, &paths).is_err());
        fs::rename(&moved, &object).unwrap();
        // Restoring a moved object changes its ctime. Refresh the preview before accepting it.
        let restored=discover(root,&Settings::default()).unwrap();
        verify_batch(&restored, &indices, &paths).unwrap();
    }

    fn staged_change(state: &App, group: &Path, change: impl FnOnce()) {
        let scan = discover(group.to_owned(), &state.settings.lock().unwrap()).unwrap();
        assert_eq!(scan.items.len(), 50);
        let token = scan.token.clone();
        *state.discovery.lock().unwrap() = Some(scan);
        let settings = state.root.join("settings.json");
        let before = fs::read(&settings).unwrap();
        let indices: Vec<_> = (0..50).collect();
        std::thread::scope(|scope| {
            let batch = scope.spawn(|| register_batch(state, &token, &indices));
            let start = std::time::Instant::now();
            let staged = || {
                fs::read_dir(&state.root)
                    .unwrap()
                    .any(|f| f.unwrap().file_name() != "settings.json")
            };
            while !staged() && !batch.is_finished() && start.elapsed().as_secs() < 30 {
                std::thread::sleep(std::time::Duration::from_millis(2));
            }
            assert!(staged(), "registration did not reach final verification");
            std::thread::sleep(std::time::Duration::from_millis(180));
            assert!(staged() && !batch.is_finished());
            change();
            let result = batch.join().unwrap();
            let disk: Settings = crate::workspace::load(&settings).unwrap();
            let memory = state.settings.lock().unwrap().projects.len();
            assert!(
                result.is_err(),
                "late change accepted: memory={memory}, disk={}",
                disk.projects.len()
            );
            assert_eq!(memory, 0);
            assert_eq!(disk.projects.len(), 0);
            assert_eq!(fs::read(&settings).unwrap(), before);
        });
    }

    fn batch_fixture() -> (tempfile::TempDir, App, PathBuf, String) {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().canonicalize().unwrap();
        let state = App {
            root: root.join("config"),
            ..Default::default()
        };
        state.update(|_| Ok(())).unwrap();
        let group = root.join("repos");
        let first = group.join("00");
        let oid = history(&first);
        for n in 1..50 {
            history(&group.join(format!("{n:02}")));
        }
        (tmp, state, group, oid)
    }

    fn symbolic_chain(p: &Path) {
        git::read_at(p, &["branch", "alias", "main"]).unwrap();
        git::read_at(p, &["symbolic-ref", "refs/heads/main", "refs/heads/alias"]).unwrap();
    }

    #[test]
    fn late_alias_change_rejects_fifty_without_publishing() {
        let (_tmp, state, group, oid) = batch_fixture();
        let p = group.join("00");
        symbolic_chain(&p);
        let alias = p.join(".git/refs/heads/alias");
        let head = fs::read(p.join(".git/HEAD")).unwrap();
        let main = fs::read(p.join(".git/refs/heads/main")).unwrap();
        staged_change(&state, &group, || {
            fs::write(&alias, "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\n").unwrap()
        });
        assert_eq!(head, fs::read(p.join(".git/HEAD")).unwrap());
        assert_eq!(main, fs::read(p.join(".git/refs/heads/main")).unwrap());
        fs::write(alias, format!("{oid}\n")).unwrap();
        let scan = discover(group, &Settings::default()).unwrap();
        let token = scan.token.clone();
        *state.discovery.lock().unwrap() = Some(scan);
        assert_eq!(
            register_batch(&state, &token, &(0..50).collect::<Vec<_>>())
                .unwrap()
                .len(),
            50
        );
    }

    #[test]
    fn late_object_loss_rejects_fifty_without_publishing() {
        let (tmp, state, group, oid) = batch_fixture();
        let object = group
            .join("00/.git/objects")
            .join(&oid[..2])
            .join(&oid[2..]);
        staged_change(&state, &group, || {
            fs::rename(&object, tmp.path().join("gone")).unwrap()
        });
    }

    #[test]
    fn another_valid_alias_target_after_preview_requires_rediscovery() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().canonicalize().unwrap();
        let p = root.join("repo");
        history(&p);
        symbolic_chain(&p);
        let tree = git::read_at(&p, &["write-tree"]).unwrap();
        let other = git::read_at(
            &p,
            &[
                "-c",
                "user.name=测试",
                "-c",
                "user.email=test@example.invalid",
                "commit-tree",
                &tree,
                "-m",
                "不同的合成提交",
            ],
        )
        .unwrap();
        let scan = discover(root.clone(), &Settings::default()).unwrap();
        git::read_at(&p, &["update-ref", "refs/heads/alias", &other]).unwrap();
        assert!(resolve(&scan, &scan.token, &[0]).is_err());
        let fresh = discover(root, &Settings::default()).unwrap();
        assert_eq!(resolve(&fresh, &fresh.token, &[0]).unwrap(), vec![p]);
    }

    #[test]
    fn intermediate_redirect_to_the_same_oid_and_symbolic_cycles_are_rejected() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().canonicalize().unwrap();
        let p = root.join("demo");
        history(&p);
        symbolic_chain(&p);
        git::read_at(&p, &["branch", "third", "HEAD"]).unwrap();
        fs::write(p.join(".git/refs/heads/main"), "ref:  refs/heads/alias\n").unwrap();
        let before = resolved_commit(&p).unwrap();
        let scan = discover(root.clone(), &Settings::default()).unwrap();
        git::read_at(
            &p,
            &["symbolic-ref", "refs/heads/alias", "refs/heads/third"],
        )
        .unwrap();
        assert_eq!(resolved_commit(&p).unwrap(), before);
        assert!(resolve(&scan, &scan.token, &[0]).is_err());
        let fresh = discover(root.clone(), &Settings::default()).unwrap();
        assert!(resolve(&fresh, &fresh.token, &[0]).is_ok());
        fs::write(p.join(".git/refs/heads/third"), "ref: refs/heads/main\n").unwrap();
        assert!(resolve(&fresh, &fresh.token, &[0]).is_err());
        let bad = discover(root, &Settings::default()).unwrap();
        assert_eq!(bad.unreadable, 1);
        assert!(bad.items.is_empty());
    }

    #[test]
    fn fast_sweep_tracks_pack_files_and_symbolic_refs_ending_in_packed_refs() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().canonicalize().unwrap();
        let p = root.join("repo");
        history(&p);
        symbolic_chain(&p);
        git::read_at(&p, &["pack-refs", "--all", "--prune"]).unwrap();
        git::read_at(&p, &["repack", "-ad"]).unwrap();
        let scan = discover(root.clone(), &Settings::default()).unwrap();
        let paths = resolve(&scan, &scan.token, &[0]).unwrap();
        verify_batch(&scan, &[0], &paths).unwrap();
        let pack = fs::read_dir(p.join(".git/objects/pack"))
            .unwrap()
            .map(|e| e.unwrap().path())
            .find(|path| path.extension().is_some_and(|ext| ext == "pack"))
            .unwrap();
        fs::rename(pack, root.join("moved-pack")).unwrap();
        assert!(verify_snapshots(&scan, &[0], &paths).is_err());
    }

    fn named_pack_file(dir: &Path, ext: &str) -> PathBuf {
        fs::read_dir(dir.join("objects/pack")).unwrap()
            .map(|e| e.unwrap().path()).find(|p| p.extension().is_some_and(|x|x==ext)).unwrap()
    }

    // Change a real file in place, keeping the inode, size and full mtime. Wait
    // for settings staging so the first repository has already passed Git's check.
    fn rewrite_during_final_check(kind:&str) {
        use std::os::unix::fs::{PermissionsExt,MetadataExt};
        let (_tmp,state,group,oid)=batch_fixture();
        let repo=group.join("00");
        let git_dir=repo.join(".git");
        let file=match kind{
            "packed-refs"=>{
                git::read_at(&repo,&["pack-refs","--all","--prune"]).unwrap();
                git_dir.join(kind)
            }
            "pack"|"idx"=>{
                git::read_at(&repo,&["repack","-ad"]).unwrap();
                named_pack_file(&git_dir,kind)
            }
            "object"=>git_dir.join("objects").join(&oid[..2]).join(&oid[2..]),
            "index"=>{
                fs::write(repo.join("example"),"synthetic").unwrap();
                git::read_at(&repo,&["add","--","example"]).unwrap();
                git_dir.join("index")
            }
            _=>unreachable!()
        };
        fs::set_permissions(&file,fs::Permissions::from_mode(0o600)).unwrap();
        let stamp=std::time::UNIX_EPOCH+std::time::Duration::from_secs(1711000000);
        let set_time=||fs::File::options().write(true).open(&file).unwrap().set_modified(stamp).unwrap();
        set_time();
        let before=fs::metadata(&file).unwrap();
        let mut data=fs::read(&file).unwrap();
        if kind=="packed-refs"{
            data=String::from_utf8(data).unwrap().replace(&oid,&"a".repeat(oid.len())).into_bytes();
        }else{data[..8].fill(0);}
        staged_change(&state,&group,||{
            fs::write(&file,&data).unwrap();
            set_time();
            let after=fs::metadata(&file).unwrap();
            assert_eq!((before.dev(),before.ino(),before.len(),before.modified().unwrap()),(after.dev(),after.ino(),after.len(),after.modified().unwrap()));
            assert_ne!((before.ctime(),before.ctime_nsec()),(after.ctime(),after.ctime_nsec()));
            let invalid=if kind=="index"{git::read_at(&repo,&["ls-files","--cached"])}else{git::read_at(&repo,&["rev-parse","--verify","HEAD^{commit}"])};
            assert!(invalid.is_err());
        });
        assert_eq!(fs::read(file).unwrap(),data);
    }

    #[test]
    fn restored_mtime_packed_refs(){rewrite_during_final_check("packed-refs");}
    #[test]
    fn restored_mtime_pack_index(){rewrite_during_final_check("idx");}
    #[test]
    fn restored_mtime_object(){rewrite_during_final_check("object");}
    #[test]
    fn restored_mtime_pack(){rewrite_during_final_check("pack");}
    #[test]
    fn restored_mtime_worktree_index(){rewrite_during_final_check("index");}

    #[test]
    fn mixed_fifty_includes_empty_and_populated_reftable(){
        let temp=tempfile::tempdir().unwrap();
        let root=temp.path().canonicalize().unwrap();
        let state=App{root:root.join("config"),..Default::default()};
        let group=root.join("mixed");
        for n in 0..50 {
            let path=group.join(format!("{n:02}"));
            if n<2{
                fs::create_dir_all(&path).unwrap();
                git::read_at(&path,&["init","-q","-b","main","--ref-format=reftable"]).unwrap();
                if n==0{history(&path);}
                assert_eq!(git::read_at(&path,&["rev-parse","--show-ref-format"]).unwrap(),"reftable");
            }else{history(&path);}
        }
        let scan=discover(group,&Settings::default()).unwrap();
        assert_eq!((scan.items.len(),scan.unreadable),(50,0));
        let token=scan.token.clone();
        *state.discovery.lock().unwrap()=Some(scan);
        let projects=register_batch(&state,&token,&(0..50).collect::<Vec<_>>()).unwrap();
        assert_eq!(projects.len(),50);
        assert!(git::status(&projects[0]).unwrap().head.is_some());
        assert!(git::status(&projects[1]).unwrap().head.is_none());
        let disk:Settings=crate::workspace::load(&state.root.join("settings.json")).unwrap();
        assert_eq!(disk.projects.len(),50);
    }

    #[test]
    fn corrupt_worktree_index_before_discovery_stops_entire_batch_without_repair(){
        let (_tmp,state,group,_)=batch_fixture();
        let file=group.join("00/.git/index");
        fs::write(&file,b"broken").unwrap();
        let before=fs::read(state.root.join("settings.json")).unwrap();
        let scan=discover(group,&Settings::default()).unwrap();
        assert_eq!(scan.items.len(),50);
        let token=scan.token.clone();
        *state.discovery.lock().unwrap()=Some(scan);
        let result=register_batch(&state,&token,&(0..50).collect::<Vec<_>>());
        assert!(result.is_err(),"corrupt worktree index accepted: {}",result.unwrap().len());
        let err=result.err().unwrap();
        assert!(err.contains("索引") && err.contains("00"),"{err}");
        assert!(state.settings.lock().unwrap().projects.is_empty());
        assert_eq!(fs::read(state.root.join("settings.json")).unwrap(),before);
        assert_eq!(fs::read(file).unwrap(),b"broken");
    }
}
