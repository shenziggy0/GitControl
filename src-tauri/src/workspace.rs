use crate::{agent, git};
use serde::{de::DeserializeOwned, Deserialize, Serialize};
use std::{
    fs,
    io::{self, Write},
    path::{Component, Path, PathBuf},
};
use tempfile::NamedTempFile;

#[derive(Clone, Deserialize, Serialize)]
pub struct Project {
    pub id: String,
    pub path: PathBuf,
    pub name: String,
    // Legacy entries did not record a kind. Once observed, a repo cannot silently become a folder.
    #[serde(default, rename = "gitExpected")]
    pub git_expected: bool,
}

#[derive(Clone, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectMeta {
    #[serde(default)]
    pub pinned: bool,
    #[serde(default)]
    pub group: Option<String>,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    #[serde(default = "schema_version")]
    pub schema_version: u32,
    pub projects: Vec<Project>,
    pub selected: Option<String>,
    #[serde(default)]
    pub agent_kind: Option<agent::Kind>,
    #[serde(default)]
    pub project_meta: std::collections::HashMap<String, ProjectMeta>,
    // Remember upgrades learned from legacy entries until the next successful settings write.
    #[serde(skip)]
    pub(crate) pending_kinds: bool,
    // Undo is scoped to this open window. The saved project list stays removed on restart.
    #[serde(skip)]
    removed: Vec<(usize, Project)>,
    // Keep discovery identities for this session, never migrate or overwrite existing settings.
    #[serde(skip)]
    pub(crate) discovered:
        std::collections::HashMap<String, crate::repository_identity::RepositoryIdentity>,
}

fn schema_version() -> u32 {
    1
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            schema_version: 1,
            projects: Vec::new(),
            selected: None,
            agent_kind: None,
            project_meta: Default::default(),
            pending_kinds: false,
            removed: Vec::new(),
            discovered: Default::default(),
        }
    }
}

impl Settings {
    pub(crate) fn learn_repository_kinds(&mut self) {
        for project in &mut self.projects {
            if !project.git_expected && fs::symlink_metadata(project.path.join(".git")).is_ok() {
                project.git_expected = true;
                self.pending_kinds = true;
            }
        }
    }
    pub fn register(&mut self, path: PathBuf) -> Project {
        let git_expected = fs::symlink_metadata(path.join(".git")).is_ok();
        if let Some(project) = self.projects.iter_mut().find(|p| p.path == path) {
            project.git_expected |= git_expected;
            return project.clone();
        }
        if let Some(index) = self.removed.iter().position(|(_, p)| p.path == path) {
            self.removed[index].1.git_expected = git_expected;
            let restored = self.reinsert(index);
            self.discovered.remove(&restored.id);
            return restored;
        }
        let name = path
            .file_name()
            .unwrap_or(path.as_os_str())
            .to_string_lossy()
            .into_owned();
        let project = Project {
            git_expected,
            id: uuid::Uuid::new_v4().to_string(),
            path,
            name,
        };
        self.projects.push(project.clone());
        project
    }

    pub(crate) fn register_verified(
        &mut self,
        path: PathBuf,
        identity: crate::repository_identity::RepositoryIdentity,
    ) -> Result<Project, String> {
        if let Some(existing) = self.projects.iter().find(|p| p.path == path) {
            if self
                .discovered
                .get(&existing.id)
                .is_some_and(|old| old != &identity)
            {
                return Err("原项目已被替换，请先移除旧登记。".into());
            }
        }
        let project = self.register(path);
        if !project.git_expected {
            return Err("Git 标记已丢失，请重新发现。".into());
        }
        self.discovered.insert(project.id.clone(), identity);
        Ok(project)
    }

    pub fn set_project_meta(
        &mut self,
        id: &str,
        pinned: Option<bool>,
        group: Option<String>,
    ) -> Result<(), String> {
        if !self.projects.iter().any(|p| p.id == id) {
            return Err("项目已移除。".into());
        }
        let meta = self.project_meta.entry(id.to_owned()).or_default();
        if let Some(pinned) = pinned {
            meta.pinned = pinned;
        }
        if let Some(group) = group {
            let trimmed = group.trim();
            if trimmed.chars().count() > 40 {
                return Err("分组名称过长（最多 40 个字符）。".into());
            }
            if trimmed == "置顶" {
                return Err("“置顶”是保留分区名称，请换一个分组名。".into());
            }
            meta.group = if trimmed.is_empty() {
                None
            } else {
                Some(trimmed.to_owned())
            };
        }
        Ok(())
    }

    pub fn rename_group(&mut self, from: &str, to: &str) -> Result<usize, String> {
        let source = from.trim();
        let target = to.trim();
        if source.is_empty() {
            return Err("请选择要重命名的分组。".into());
        }
        if target.is_empty() {
            return Err("新的分组名称不能为空。".into());
        }
        if target.chars().count() > 40 {
            return Err("分组名称过长（最多 40 个字符）。".into());
        }
        if target == "置顶" {
            return Err("“置顶”是保留分区名称，请换一个分组名。".into());
        }
        let ids: Vec<String> = self
            .projects
            .iter()
            .filter(|p| {
                self.project_meta
                    .get(&p.id)
                    .and_then(|meta| meta.group.as_deref())
                    == Some(source)
            })
            .map(|p| p.id.clone())
            .collect();
        if ids.is_empty() {
            return Err("该分组下没有项目。".into());
        }
        for id in &ids {
            self.project_meta.entry(id.clone()).or_default().group = Some(target.to_owned());
        }
        Ok(ids.len())
    }

    pub fn remove(&mut self, id: &str) -> Result<(), String> {
        let index = self
            .projects
            .iter()
            .position(|p| p.id == id)
            .ok_or("项目已移除。")?;
        self.removed.push((index, self.projects.remove(index)));
        if self.selected.as_deref() == Some(id) {
            self.selected = self.projects.first().map(|p| p.id.clone());
        }
        Ok(())
    }

    pub fn restore(&mut self, id: &str) -> Result<(), String> {
        let index = self
            .removed
            .iter()
            .position(|(_, p)| p.id == id)
            .ok_or("该列表项已恢复或无法撤销。")?;
        self.reinsert(index);
        Ok(())
    }

    fn reinsert(&mut self, index: usize) -> Project {
        let (slot, project) = self.removed.remove(index);
        self.projects
            .insert(slot.min(self.projects.len()), project.clone());
        if self.selected.is_none() {
            self.selected = Some(project.id.clone());
        }
        project
    }
}

pub fn project(path: &Path) -> Result<PathBuf, String> {
    workflow_path(path, None)
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ProjectKind {
    Git,
    Folder,
}

pub fn workflow_path(path: &Path, kind: Option<ProjectKind>) -> Result<PathBuf, String> {
    let path = path.canonicalize().map_err(|e| e.to_string())?;
    if !path.is_dir() {
        return Err("请选择项目目录。".into());
    }
    match (kind, worktree_root(&path)?) {
        (Some(ProjectKind::Git), None) => {
            Err("这个目录不是 Git 工作树，请选择要打开的 Git 仓库。".into())
        }
        (Some(ProjectKind::Folder), Some(_)) => {
            Err("请选择包含多个仓库的父目录。当前选择位于 Git 工作树内。".into())
        }
        (_, root) => Ok(root.unwrap_or(path)),
    }
}

// Only the folder picker may resolve a subdirectory to its nearest enclosing worktree.
// Stop at the first marker even if Git rejects it; do not fall through to an outer repo.
pub(crate) fn worktree_root(path: &Path) -> Result<Option<PathBuf>, String> {
    for candidate in path.ancestors() {
        if candidate.file_name().is_some_and(|name| name == ".git") {
            return Err("请选择工作树，不要选择 Git 元数据目录。".into());
        }
        let marker = match fs::symlink_metadata(candidate.join(".git")) {
            Ok(meta) => meta,
            Err(err) if err.kind() == io::ErrorKind::NotFound => {
                if candidate.join("HEAD").is_file() && candidate.join("objects").is_dir() {
                    return Err("此目录不是可操作的 Git 工作树。".into());
                }
                continue;
            }
            Err(err) => return Err(format!("无法核对 Git 标记：{err}")),
        };
        if !marker.is_dir() && !marker.is_file() {
            return Err("不支持的 Git 标记。".into());
        }
        let raw = git::read_at(candidate, &["rev-parse", "--show-toplevel"])
            .map_err(|_| "无法验证仓库，Git 元数据可能损坏或不可访问。".to_string())?;
        let root = PathBuf::from(raw)
            .canonicalize()
            .map_err(|e| e.to_string())?;
        if root != candidate {
            return Err("工作树根目录不匹配，请重新检查仓库。".into());
        }
        return Ok(Some(root));
    }
    Ok(None)
}

pub struct ChildScan {
    pub paths: Vec<PathBuf>,
    pub identities:
        std::collections::HashMap<PathBuf, crate::repository_identity::RepositoryIdentity>,
    pub unreadable_count: usize,
}

fn scan_root(parent: &Path) -> Result<PathBuf, String> {
    let root = parent
        .canonicalize()
        .map_err(|e| format!("无法访问父目录：{e}"))?;
    if !root.is_dir() || parent.is_symlink() {
        return Err("父目录已失效，请重新选择目录。".into());
    }
    if child_worktree(&root)? || worktree_root(&root)?.is_some() {
        return Err("此目录已属于 Git 工作树，请直接打开仓库。".into());
    }
    Ok(root)
}

fn skip_directory(name: &std::ffi::OsStr) -> bool {
    matches!(
        name.to_str(),
        Some(".git" | "node_modules" | "dist" | "target" | "build")
    )
}

fn child_worktree(path: &Path) -> Result<bool, String> {
    let marker = match fs::symlink_metadata(path.join(".git")) {
        Ok(marker) => marker,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(false),
        Err(e) => return Err(e.to_string()),
    };
    if (marker.is_dir() || marker.is_file()) && worktree_root(path)?.as_deref() == Some(path) {
        return Ok(true);
    }
    Err("无法验证目录的 Git 工作树。".into())
}

pub fn scan_children(parent: &Path) -> Result<ChildScan, String> {
    let root = scan_root(parent)?;
    let mut scan = ChildScan {
        paths: Vec::new(),
        identities: Default::default(),
        unreadable_count: 0,
    };
    scan_directory(&root, Path::new(""), 2, &mut scan)
        .map_err(|e| format!("无法读取父目录：{e}"))?;
    scan.paths.sort_unstable();
    Ok(scan)
}

fn scan_directory(
    root: &Path,
    relative: &Path,
    levels: u8,
    scan: &mut ChildScan,
) -> io::Result<()> {
    for entry in fs::read_dir(root.join(relative))? {
        let Ok((name, kind)) = entry.and_then(|e| Ok((e.file_name(), e.file_type()?))) else {
            scan.unreadable_count += 1;
            continue;
        };
        if !kind.is_dir() || skip_directory(&name) {
            continue;
        }
        if name.to_str().is_none() {
            scan.unreadable_count += 1;
            continue;
        }
        let child = relative.join(name);
        match child_worktree(&root.join(&child)) {
            Ok(true) => {
                match crate::repository_identity::RepositoryIdentity::read(&root.join(&child)) {
                    Ok(id) => {
                        scan.identities.insert(child.clone(), id);
                        scan.paths.push(child);
                    }
                    Err(_) => scan.unreadable_count += 1,
                }
            }
            Ok(false) if levels > 1 => {
                if scan_directory(root, &child, levels - 1, scan).is_err() {
                    scan.unreadable_count += 1;
                }
            }
            Ok(false) => {}
            Err(_) => scan.unreadable_count += 1,
        }
    }
    Ok(())
}

pub fn open_child(parent: &Path, relative: &Path) -> Result<PathBuf, String> {
    let stale = || "子仓库已移动或不可访问，请重新扫描。".to_string();
    let root = scan_root(parent).map_err(|_| stale())?;
    let mut candidate = root.clone();
    let mut components = relative.components().peekable();
    if !(1..=2).contains(&relative.components().count()) {
        return Err(stale());
    }
    while let Some(component) = components.next() {
        let Component::Normal(name) = component else {
            return Err(stale());
        };
        if skip_directory(name) {
            return Err(stale());
        }
        candidate.push(name);
        if !fs::symlink_metadata(&candidate).is_ok_and(|kind| kind.is_dir())
            || candidate.canonicalize().ok().as_deref() != Some(candidate.as_path())
        {
            return Err(stale());
        }
        let is_worktree = child_worktree(&candidate).map_err(|_| stale())?;
        if is_worktree != components.peek().is_none() {
            return Err(stale());
        }
    }
    Ok(candidate)
}

pub fn load<T: DeserializeOwned + Default>(path: &Path) -> Result<T, String> {
    match fs::read(path) {
        Ok(bytes) => serde_json::from_slice(&bytes)
            .map_err(|e| format!("无法读取应用数据 {}：{e}", path.display())),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(T::default()),
        Err(e) => Err(e.to_string()),
    }
}

pub fn save<T: Serialize + ?Sized>(path: &Path, value: &T) -> Result<(), String> {
    save_checked(path, value, || Ok(()))
}

pub(crate) fn save_checked<T: Serialize + ?Sized>(
    path: &Path,
    value: &T,
    check: impl FnOnce() -> Result<(), String>,
) -> Result<(), String> {
    let dir = path.parent().ok_or("缺少数据目录")?;
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let mut file = NamedTempFile::new_in(dir).map_err(|e| e.to_string())?;
    serde_json::to_writer(&mut file, value).map_err(|e| e.to_string())?;
    file.flush()
        .and_then(|_| file.as_file().sync_all())
        .map_err(|e| e.to_string())?;
    // Recheck after the potentially slow serialization and fsync, immediately before rename.
    check()?;
    file.persist(path).map_err(|e| e.to_string())?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn project_meta_roundtrips_and_legacy_settings_default_empty() {
        let dir = tempfile::tempdir().unwrap();
        let repo = dir.path().join("repo");
        fs::create_dir(&repo).unwrap();
        let mut settings = Settings::default();
        let project = settings.register(repo);
        settings
            .set_project_meta(&project.id, Some(true), Some("  工作  ".into()))
            .unwrap();
        let saved = dir.path().join("settings.json");
        save(&saved, &settings).unwrap();
        let mut loaded: Settings = load(&saved).unwrap();
        let meta = loaded.project_meta.get(&project.id).unwrap();
        assert!(meta.pinned);
        assert_eq!(meta.group.as_deref(), Some("工作"));
        assert!(loaded
            .set_project_meta(&project.id, None, Some("x".repeat(41)))
            .is_err());
        assert!(loaded
            .set_project_meta(&project.id, None, Some("置顶".into()))
            .is_err());
        assert_eq!(loaded.rename_group("工作", "项目组").unwrap(), 1);
        assert_eq!(
            loaded.project_meta.get(&project.id).unwrap().group.as_deref(),
            Some("项目组")
        );
        assert!(loaded.rename_group("工作", "不存在").is_err());
        assert!(loaded.rename_group("项目组", "置顶").is_err());
        assert!(loaded.rename_group("项目组", "").is_err());
        let legacy: Settings = serde_json::from_str(
            r#"{"projects":[],"selected":null,"schemaVersion":1}"#,
        )
        .unwrap();
        assert!(legacy.project_meta.is_empty());
    }
}
