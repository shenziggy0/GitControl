use super::{
    git,
    workspace::{self, Project},
};
use std::{fs, path::Path, process::Command};

#[test]
fn removing_and_restoring_repositories_keeps_their_identity_and_order() {
    let root = tempfile::tempdir().unwrap();
    let mut settings: workspace::Settings =
        serde_json::from_str(r#"{"projects":[],"selected":null}"#).unwrap();
    let mut projects = Vec::new();
    for name in ["first", "second", "third"] {
        let path = root.path().join(name);
        fs::create_dir(&path).unwrap();
        run(&path, &["init", "-q"]);
        projects.push(settings.register(path));
    }
    settings.selected = Some(projects[1].id.clone());
    settings.remove(&projects[1].id).unwrap();
    assert_eq!(settings.selected.as_ref(), Some(&projects[0].id));
    settings.remove(&projects[0].id).unwrap();
    assert_eq!(settings.selected.as_ref(), Some(&projects[2].id));
    settings.restore(&projects[0].id).unwrap();
    settings.restore(&projects[1].id).unwrap();
    assert_eq!(
        settings.projects.iter().map(|p| &p.id).collect::<Vec<_>>(),
        projects.iter().map(|p| &p.id).collect::<Vec<_>>()
    );
    assert_eq!(settings.selected.as_ref(), Some(&projects[2].id));
    settings.remove(&projects[1].id).unwrap();
    let saved = serde_json::to_string(&settings).unwrap();
    assert!(!saved.contains(&projects[1].id));
    let reopened = settings.register(projects[1].path.clone());
    assert_eq!(reopened.id, projects[1].id);
    assert!(settings.restore(&projects[1].id).is_err());
    assert_eq!(settings.projects.len(), 3);
}

fn run(path: &Path, argv: &[&str]) -> String {
    let output = Command::new("git")
        .current_dir(path)
        .args(argv)
        .output()
        .unwrap();
    assert!(
        output.status.success(),
        "{argv:?}: {}",
        String::from_utf8_lossy(&output.stderr)
    );
    String::from_utf8(output.stdout).unwrap().trim().to_string()
}

fn repository(path: &Path) -> Project {
    run(path, &["init", "-b", "main"]);
    run(path, &["config", "user.name", "GitControl"]);
    run(
        path,
        &["config", "user.email", "gitcontrol@example.invalid"],
    );
    for file in ["first", "second"] {
        fs::write(path.join(file), "原始\n").unwrap();
    }
    run(path, &["add", "."]);
    run(path, &["commit", "-m", "初始提交"]);
    Project {
        git_expected: true,
        id: "real-test".into(),
        path: path.to_path_buf(),
        name: "实际仓库".into(),
    }
}

#[test]
fn workflow_folder_choices_validate_real_paths_before_registering() {
    use workspace::ProjectKind::{Folder, Git};
    let parent = tempfile::tempdir().unwrap();
    let folder = parent.path().canonicalize().unwrap();
    let repo = folder.join("仓库");
    fs::create_dir(&repo).unwrap();
    repository(&repo);
    let nested = repo.join("文档");
    fs::create_dir(&nested).unwrap();
    assert_eq!(workspace::workflow_path(&nested, Some(Git)).unwrap(), repo);
    assert_eq!(
        workspace::workflow_path(&folder, Some(Folder)).unwrap(),
        folder
    );
    assert!(workspace::workflow_path(&repo, Some(Folder)).is_err());
    assert!(workspace::workflow_path(&folder, Some(Git)).is_err());
    assert_eq!(workspace::project(&nested).unwrap(), repo);
}

#[test]
fn staged_merge_resolution_still_requires_finishing_the_git_operation() {
    let root = tempfile::tempdir().unwrap();
    let project = repository(root.path());
    let path = &project.path;
    run(path, &["checkout", "-b", "topic"]);
    fs::write(path.join("first"), "主题分支\n").unwrap();
    run(path, &["commit", "-am", "编辑主题分支"]);
    run(path, &["checkout", "main"]);
    fs::write(path.join("first"), "主分支\n").unwrap();
    run(path, &["commit", "-am", "编辑主分支"]);
    let merge = Command::new("git")
        .current_dir(path)
        .args(["merge", "topic"])
        .output()
        .unwrap();
    assert_eq!(merge.status.code(), Some(1));
    let state = || serde_json::to_value(git::status(&project).unwrap()).unwrap();
    assert_eq!(state()["operation_in_progress"], true);
    fs::write(path.join("first"), "合并后的内容\n").unwrap();
    run(path, &["add", "first"]);
    assert_eq!(state()["operation_in_progress"], true);
    run(path, &["commit", "-m", "完成冲突合并"]);
    assert_eq!(state()["operation_in_progress"], false);
}

#[test]
fn discovers_worktrees_within_two_levels_and_revalidates_on_open() {
    let root = tempfile::tempdir().unwrap();
    let parent = root.path().canonicalize().unwrap();
    for relative in [
        "api",
        "team",
        "empty",
        "too/deep/repo",
        "dist/repo",
        "api/nested",
    ] {
        fs::create_dir_all(parent.join(relative)).unwrap();
    }
    repository(&parent.join("api"));
    run(
        &parent.join("api"),
        &["worktree", "add", "-b", "team-api", "../team/api"],
    );
    for relative in ["empty", "too/deep/repo", "dist/repo", "api/nested"] {
        run(&parent.join(relative), &["init", "-b", "main"]);
    }
    let outside = tempfile::tempdir().unwrap();
    repository(outside.path());
    std::os::unix::fs::symlink(outside.path(), parent.join("alias")).unwrap();

    let scan = workspace::scan_children(&parent).unwrap();
    assert_eq!(
        scan.paths,
        [Path::new("api"), Path::new("empty"), Path::new("team/api")]
    );
    assert_eq!(scan.unreadable_count, 0);
    let path = workspace::open_child(&parent, Path::new("team/api")).unwrap();
    assert_eq!(run(&path, &["branch", "--show-current"]), "team-api");
    assert!(workspace::open_child(&parent, Path::new("api/nested")).is_err());
    assert!(workspace::open_child(&parent, Path::new("too/deep/repo")).is_err());
    assert!(workspace::open_child(&parent, Path::new("team/../api")).is_err());

    fs::rename(parent.join("team/api"), parent.join("team/moved")).unwrap();
    std::os::unix::fs::symlink(outside.path(), parent.join("team/api")).unwrap();
    assert!(workspace::open_child(&parent, Path::new("team/api")).is_err());
}

#[test]
fn separates_empty_and_incomplete_scans_from_parent_errors() {
    let root = tempfile::tempdir().unwrap();
    let parent = root.path();
    let empty = workspace::scan_children(parent).unwrap();
    assert!(empty.paths.is_empty());
    assert_eq!(empty.unreadable_count, 0);
    let broken = parent.join("broken");
    fs::create_dir(&broken).unwrap();
    fs::write(broken.join(".git"), "gitdir: missing\n").unwrap();
    let incomplete = workspace::scan_children(parent).unwrap();
    assert!(incomplete.paths.is_empty());
    assert_eq!(incomplete.unreadable_count, 1);
    assert!(workspace::scan_children(&parent.join("missing")).is_err());
    let repository_path = parent.join("repo");
    fs::create_dir(&repository_path).unwrap();
    repository(&repository_path);
    assert!(workspace::scan_children(&repository_path).is_err());
}

#[test]
fn sidebar_tags_locate_their_commit_including_tag_only_history() {
    let temp = tempfile::tempdir().unwrap();
    let path = temp.path();
    let project = repository(path);
    run(path, &["switch", "--detach"]);
    run(path, &["commit", "--allow-empty", "-m", "仅标签保留的提交"]);
    let target = run(path, &["rev-parse", "HEAD"]);
    run(path, &["tag", "light"]);
    run(path, &["tag", "-a", "release", "-m", "版本说明"]);
    run(path, &["tag", "-a", "nested", "release", "-m", "嵌套标签"]);
    run(path, &["tag", "file", "HEAD:first"]);
    run(path, &["switch", "main"]);

    let status = git::status(&project).unwrap();
    let tags = status.tags;
    assert_eq!(tags.len(), 4);
    for name in ["release", "nested", "light"] {
        let tag = tags.iter().find(|tag| tag.name == name).unwrap();
        assert_eq!(tag.oid.as_deref(), Some(target.as_str()), "{name}");
        assert!(!tag.unavailable, "{name}");
    }
    let file = tags.iter().find(|tag| tag.name == "file").unwrap();
    assert!(file.oid.is_none());
    assert!(!file.unavailable);
    let tips: Vec<_> = status
        .head
        .into_iter()
        .chain(tags.into_iter().filter_map(|tag| tag.oid))
        .collect();
    assert!(git::history(&project, &tips)
        .unwrap()
        .iter()
        .any(|commit| commit.sha == target));
}

#[test]
fn history_page_returns_ordered_chunks_without_gaps() {
    let temp = tempfile::tempdir().unwrap();
    let path = temp.path();
    let project = repository(path);
    for index in 0..6 {
        fs::write(path.join("first"), format!("改 {index}\n")).unwrap();
        run(path, &["add", "first"]);
        run(path, &["commit", "-m", &format!("分页提交 {index}")]);
    }
    let status = git::status(&project).unwrap();
    let tips: Vec<_> = status.head.into_iter().collect();
    let all = git::history(&project, &tips).unwrap();
    assert!(all.len() >= 7);

    let snapshot = git::history_snapshot(&project, &tips).unwrap();
    assert_eq!(snapshot.len(), all.len());
    assert_eq!(snapshot[0], all[0].sha);
    let cached = git::history_page_from_oids(&project, &snapshot, 0, 3).unwrap();
    assert_eq!(cached.commits.len(), 3);
    assert!(cached.has_more);
    assert_eq!(cached.commits[0].sha, all[0].sha);
    let cached_tail =
        git::history_page_from_oids(&project, &snapshot, snapshot.len(), 3).unwrap();
    assert!(cached_tail.commits.is_empty());
    assert!(!cached_tail.has_more);
    let first = git::history_page(&project, &tips, 0, 3).unwrap();
    assert_eq!(first.commits.len(), 3);
    assert!(first.has_more);
    assert_eq!(first.commits[0].sha, all[0].sha);
    let second = git::history_page(&project, &tips, 3, 3).unwrap();
    assert_eq!(second.commits.len(), 3);
    assert_eq!(second.commits[0].sha, all[3].sha);
    let tail = git::history_page(&project, &tips, all.len(), 3).unwrap();
    assert!(tail.commits.is_empty());
    assert!(!tail.has_more);
    assert!(git::history_page(&project, &tips, 0, 0).is_ok());
}

#[test]
fn missing_tag_object_keeps_the_workbench_and_other_tags_available() {
    let temp = tempfile::tempdir().unwrap();
    let path = temp.path();
    let project = repository(path);
    run(path, &["tag", "healthy"]);
    run(path, &["tag", "-a", "missing", "-m", "待删除的标签对象"]);
    let oid = run(path, &["rev-parse", "refs/tags/missing"]);
    let (directory, object) = oid.split_at(2);
    fs::remove_file(path.join(".git/objects").join(directory).join(object)).unwrap();
    fs::write(path.join("first"), "修改\n").unwrap();

    let status = git::status(&project).unwrap();
    assert_eq!(status.branch.as_deref(), Some("main"));
    assert_eq!(status.files[0].path, "first");
    assert!(status.tags_error.is_none());
    assert_eq!(status.tags.len(), 2);
    assert_eq!(status.tags[0].name, "healthy");
    assert_eq!(status.tags[0].oid, status.head);
    assert_eq!(status.tags[1].name, "missing");
    assert!(status.tags[1].oid.is_none());
    assert!(status.tags[1].unavailable);
}

#[test]
fn reads_real_index_and_worktree() {
    let temp = tempfile::tempdir().unwrap();
    let project = repository(temp.path());
    fs::write(temp.path().join("first"), "暂存\n").unwrap();
    run(temp.path(), &["add", "first"]);
    fs::write(temp.path().join("first"), "继续编辑\n").unwrap();
    fs::write(temp.path().join("new file"), "新增\n").unwrap();
    let status = git::status(&project).unwrap();
    assert_eq!(status.branch.as_deref(), Some("main"));
    assert_eq!(status.files.iter().filter(|f| f.path == "first").count(), 2);
    assert_eq!(
        status.files.iter().filter(|f| f.path == "new file").count(),
        1
    );
}

#[test]
fn claude_reference_reads_the_requested_commit_in_its_project() {
    let temp = tempfile::tempdir().unwrap();
    let path = temp.path();
    let project = repository(path);
    fs::write(path.join("first"), "旧提交的内容\n").unwrap();
    run(path, &["commit", "-am", "旧提交标题"]);
    let old = run(path, &["rev-parse", "HEAD"]);
    fs::write(path.join("second"), "当前提交的内容\n").unwrap();
    run(path, &["commit", "-am", "当前提交标题"]);
    let before = run(path, &["status", "--porcelain=v2", "--branch"]);

    let context = super::agent::commit_context(&project, &old).unwrap();
    assert_eq!(context["sha"], old);
    assert_eq!(context["subject"], "旧提交标题");
    assert_eq!(context["file_count"], 1);
    assert_eq!(context["files"][0]["path"], "first");
    assert!(context["diff_excerpts"][0]["patch"]
        .as_str()
        .unwrap()
        .contains("+旧提交的内容"));
    assert_eq!(run(path, &["status", "--porcelain=v2", "--branch"]), before);
    let blob = run(path, &["rev-parse", "HEAD:first"]);
    assert!(super::agent::commit_context(&project, &blob).is_err());
}

#[test]
fn partial_commit_preserves_index_and_worktree() {
    let temp = tempfile::tempdir().unwrap();
    let project = repository(temp.path());
    for file in ["first", "second"] {
        fs::write(temp.path().join(file), "暂存\n").unwrap();
    }
    run(temp.path(), &["add", "."]);
    fs::write(temp.path().join("first"), "继续编辑\n").unwrap();
    let status = git::status(&project).unwrap();
    let chosen = status
        .files
        .iter()
        .filter(|f| f.path == "first" && f.group == "staged")
        .cloned()
        .collect::<Vec<_>>();
    git::commit(&project, &status, &chosen, "提交第一份改动").unwrap();
    assert_eq!(run(temp.path(), &["show", "HEAD:first"]), "暂存");
    assert_eq!(run(temp.path(), &["show", "HEAD:second"]), "原始");
    assert_eq!(
        run(temp.path(), &["diff", "--cached", "--name-only"]),
        "second"
    );
    assert_eq!(
        fs::read_to_string(temp.path().join("first")).unwrap(),
        "继续编辑\n"
    );
}

#[test]
fn selected_rename_commits_edits_to_its_destination() {
    check_selected_rename(false);
}

#[test]
fn selected_rename_leaves_a_reused_source_path_untracked() {
    check_selected_rename(true);
}

fn check_selected_rename(reuse_source: bool) {
    let temp = tempfile::tempdir().unwrap();
    let path = temp.path();
    let project = repository(path);
    run(path, &["mv", "first", "renamed"]);
    fs::write(path.join("renamed"), "改名后继续编辑\n").unwrap();
    if reuse_source {
        fs::write(path.join("first"), "未选的新文件\n").unwrap();
    }
    let status = git::status(&project).unwrap();
    let chosen: Vec<_> = status
        .files
        .iter()
        .filter(|f| f.path == "renamed")
        .cloned()
        .collect();
    assert_eq!(chosen.len(), 2);
    git::commit(&project, &status, &chosen, "提交重命名及后续编辑").unwrap();
    let staged = chosen.iter().find(|f| f.group == "staged").unwrap();
    let unstaged = chosen.iter().find(|f| f.group == "unstaged").unwrap();
    assert_eq!(staged.old.as_deref(), Some("first"));
    assert!(unstaged.old.is_none());
    assert_eq!(
        run(path, &["ls-tree", "--name-only", "HEAD"]),
        "renamed\nsecond"
    );
    assert_eq!(run(path, &["show", "HEAD:renamed"]), "改名后继续编辑");
    assert_eq!(run(path, &["diff", "--cached", "--name-only"]), "");
    assert_eq!(
        fs::read_to_string(path.join("renamed")).unwrap(),
        "改名后继续编辑\n"
    );
    if reuse_source {
        assert_eq!(run(path, &["status", "--porcelain"]), "?? first");
        assert_eq!(
            fs::read_to_string(path.join("first")).unwrap(),
            "未选的新文件\n"
        );
    } else {
        assert_eq!(run(path, &["status", "--porcelain"]), "");
        assert!(!path.join("first").exists());
    }
}

#[test]
fn selected_copy_leaves_its_sources_staged_edit_out_of_the_commit() {
    let temp = tempfile::tempdir().unwrap();
    let path = temp.path();
    let project = repository(path);
    run(path, &["config", "status.renames", "copies"]);
    fs::copy(path.join("first"), path.join("copied")).unwrap();
    fs::write(path.join("first"), "另外暂存的原文件改动\n").unwrap();
    run(path, &["add", "copied", "first"]);
    let status = git::status(&project).unwrap();
    let copied = status.files.iter().find(|f| f.path == "copied").unwrap();
    assert_eq!(copied.code, "C");
    assert_eq!(copied.old.as_deref(), Some("first"));
    git::commit(
        &project,
        &status,
        std::slice::from_ref(copied),
        "只提交复制的文件",
    )
    .unwrap();
    assert_eq!(run(path, &["show", "HEAD:copied"]), "原始");
    assert_eq!(run(path, &["show", "HEAD:first"]), "原始");
    assert_eq!(run(path, &["diff", "--cached", "--name-only"]), "first");
    assert_eq!(run(path, &["show", ":first"]), "另外暂存的原文件改动");
}

#[test]
fn remote_ref_is_verified_and_fetched_without_changing_local_refs() {
    let directory = tempfile::tempdir().unwrap();
    let clone = directory.path().join("clone");
    fs::create_dir(&clone).unwrap();
    let original = repository(&clone);
    let bare = directory.path().join("remote.git");
    run(
        directory.path(),
        &["init", "--bare", bare.to_str().unwrap()],
    );
    run(&clone, &["remote", "add", "origin", bare.to_str().unwrap()]);
    run(&clone, &["push", "-u", "origin", "main"]);
    let other = directory.path().join("other");
    run(
        directory.path(),
        &[
            "clone",
            "-b",
            "main",
            bare.to_str().unwrap(),
            other.to_str().unwrap(),
        ],
    );
    run(&other, &["config", "user.name", "GitControl"]);
    run(
        &other,
        &["config", "user.email", "gitcontrol@example.invalid"],
    );
    run(&other, &["switch", "-c", "cloud-only"]);
    fs::write(other.join("new"), "云端新数据\n").unwrap();
    run(&other, &["add", "."]);
    run(&other, &["commit", "-m", "添加云端文件"]);
    run(&other, &["push", "origin", "cloud-only"]);
    let mut remote = git::verify_remote(&original, "origin").unwrap();
    assert_eq!(remote.refs.len(), 2);
    assert!(remote
        .refs
        .iter()
        .any(|r| r.name == "origin/cloud-only" && !r.available));
    git::hydrate_remote(&original, &mut remote);
    assert!(
        remote.refs.iter().all(|r| r.available),
        "{:?}",
        remote.history_error
    );
    let current = git::status(&original).unwrap();
    assert_eq!(current.branch.as_deref(), Some("main"));
    assert!(current.files.is_empty());
    assert_eq!(current.local.len(), 1);
    assert!(current
        .tracking
        .iter()
        .all(|b| b.name != "origin/cloud-only"));
    let refs = remote
        .refs
        .iter()
        .map(|r| r.oid.clone())
        .collect::<Vec<_>>();
    assert_eq!(git::history(&original, &refs).unwrap().len(), 2);
    run(&other, &["push", "origin", "--delete", "cloud-only"]);
    assert_eq!(
        git::verify_remote(&original, "origin").unwrap().refs.len(),
        1
    );
}

#[test]
fn commit_with_selected_untracked_file_preserves_other_staged_changes() {
    let temp = tempfile::tempdir().unwrap();
    let project = repository(temp.path());
    fs::write(temp.path().join("first"), "暂存\n").unwrap();
    fs::write(temp.path().join("new file"), "新增\n").unwrap();
    run(temp.path(), &["add", "first"]);
    let status = git::status(&project).unwrap();
    let chosen = status
        .files
        .iter()
        .filter(|f| f.group == "untracked")
        .cloned()
        .collect::<Vec<_>>();
    assert!(crate::agent::commit_request("这些改动可以提交吗？", &status, &chosen).is_none());
    assert!(
        crate::agent::commit_request("请提交选中的改动", &status, &chosen)
            .unwrap()
            .is_ok()
    );
    git::commit(&project, &status, &chosen, "添加新文件").unwrap();
    assert_eq!(run(temp.path(), &["show", "HEAD:new file"]), "新增");
    assert_eq!(
        run(temp.path(), &["diff", "--cached", "--name-only"]),
        "first"
    );
}

#[test]
fn rfc0006_reads_diff_origin_and_finds_unopened_worktree() {
    let temp = tempfile::tempdir().unwrap();
    let project = repository(temp.path());
    fs::write(project.path.join("first"), "两瓶水\n").unwrap();
    run(&project.path, &["commit", "-am", "更新用水清单"]);
    let head = run(&project.path, &["rev-parse", "HEAD"]);
    let preview = git::diff_preview(&project, Some(&head), "first", "", None).unwrap();
    assert!(preview
        .lines
        .iter()
        .any(|line| line.new == Some(1) && line.text == "两瓶水"));
    assert_eq!(
        git::line_origin(&project, &head, "first", 1)
            .unwrap()
            .commit
            .sha,
        head
    );
    assert_eq!(
        git::search_local(&project, "用水")
            .unwrap()
            .iter()
            .find_map(|hit| hit.commit.as_ref())
            .unwrap()
            .sha,
        head
    );
}

#[test]
fn rfc0006_push_uses_the_previewed_target_and_rejects_a_stale_preview() {
    let temp = tempfile::tempdir().unwrap();
    let path = temp.path().canonicalize().unwrap().join("project");
    fs::create_dir(&path).unwrap();
    let project = repository(&path);
    let remote = temp.path().join("remote.git");
    fs::create_dir(&remote).unwrap();
    run(&remote, &["init", "--bare", "-b", "main"]);
    run(
        &path,
        &["remote", "add", "origin", remote.to_str().unwrap()],
    );
    run(&path, &["push", "-u", "origin", "main"]);
    fs::write(path.join("first"), "下一份改动\n").unwrap();
    run(&path, &["commit", "-am", "更新第一份改动"]);
    let preview = git::sync_preview(&project, true).unwrap();
    assert_eq!(preview.commits.len(), 1);
    let target = git::status(&project).unwrap().upstream_urls.unwrap();
    assert_eq!(target.fetch_id.as_ref(), Some(&preview.target_id));
    assert_eq!(target.push_id.as_ref(), Some(&preview.target_id));
    let mut previews = super::workbench::PushPreviews::default();
    previews.begin(&project.id, "old");
    previews.invalidate(&project.id);
    previews.begin(&project.id, "new");
    previews
        .publish(&project.id, "new", preview.clone())
        .unwrap();
    assert!(previews
        .publish(&project.id, "old", preview.clone())
        .is_err());
    assert!(previews.take("other-project", "new").is_err());
    assert!(previews.take(&project.id, "old").is_err());
    let preview = previews.take(&project.id, "new").unwrap();
    assert!(previews.take(&project.id, "new").is_err());
    let head = run(&path, &["rev-parse", "HEAD"]);
    assert_eq!(git::push_preview(&project, &preview).unwrap(), head);
    assert_eq!(run(&remote, &["rev-parse", "main"]), head);
    assert!(git::push_preview(&project, &preview).is_err());
}

#[test]
fn rfc0006_snapshot_restores_only_the_selected_file_and_supports_undo() {
    let temp = tempfile::tempdir().unwrap();
    let path = temp.path().canonicalize().unwrap().join("project");
    fs::create_dir(&path).unwrap();
    let project = repository(&path);
    let store = temp.path().join("data");
    fs::write(path.join("first"), "快照内容\n").unwrap();
    run(&path, &["add", "first"]);
    fs::write(path.join("second"), "别动\n").unwrap();
    let snapshot = super::snapshots::create(&store, &project, "改动前").unwrap();
    fs::write(path.join("first"), "之后的内容\n").unwrap();
    let preview = super::snapshots::preview(&store, &project, &snapshot.id).unwrap();
    let row = preview.iter().find(|row| row.path == "first").unwrap();
    let undo =
        super::snapshots::restore(&store, &project, &snapshot.id, "first", &row.version).unwrap();
    assert_eq!(
        fs::read_to_string(path.join("first")).unwrap(),
        "快照内容\n"
    );
    assert_eq!(fs::read_to_string(path.join("second")).unwrap(), "别动\n");
    assert_eq!(run(&path, &["show", ":first"]), "快照内容");
    let preview = super::snapshots::preview(&store, &project, &undo.id).unwrap();
    let row = preview.iter().find(|row| row.path == "first").unwrap();
    super::snapshots::restore(&store, &project, &undo.id, "first", &row.version).unwrap();
    assert_eq!(
        fs::read_to_string(path.join("first")).unwrap(),
        "之后的内容\n"
    );
}

#[test]
fn rfc0006_pushurl_is_not_rewritten_again_when_pushing() {
    let temp = tempfile::tempdir().unwrap();
    let path = temp.path().canonicalize().unwrap().join("work");
    fs::create_dir(&path).unwrap();
    let project = repository(&path);
    let receive = temp.path().join("receive.git");
    let other = temp.path().join("other.git");
    for remote in [&receive, &other] {
        fs::create_dir(remote).unwrap();
        run(remote, &["init", "--bare", "-b", "main"]);
        run(&path, &["push", remote.to_str().unwrap(), "main"]);
    }
    let original = run(&path, &["rev-parse", "HEAD"]);
    run(&path, &["remote", "add", "origin", other.to_str().unwrap()]);
    run(&path, &["config", "branch.main.remote", "origin"]);
    run(&path, &["config", "branch.main.merge", "refs/heads/main"]);
    run(
        &path,
        &[
            "remote",
            "set-url",
            "--push",
            "origin",
            receive.to_str().unwrap(),
        ],
    );
    let key = format!("url.{}.pushInsteadOf", other.display());
    run(&path, &["config", &key, receive.to_str().unwrap()]);
    fs::write(path.join("first"), "只去接收端\n").unwrap();
    run(&path, &["commit", "-am", "检查实际推送地址"]);
    let preview = git::sync_preview(&project, true).unwrap();
    let target = git::status(&project).unwrap().upstream_urls.unwrap();
    assert_ne!(target.fetch_id, target.push_id);
    assert_eq!(target.push_id.as_ref(), Some(&preview.target_id));
    let head = run(&path, &["rev-parse", "HEAD"]);
    assert_eq!(git::push_preview(&project, &preview).unwrap(), head);
    assert_eq!(run(&receive, &["rev-parse", "main"]), head);
    assert_eq!(run(&other, &["rev-parse", "main"]), original);
    run(
        &path,
        &[
            "config",
            "--add",
            "remote.origin.pushurl",
            other.to_str().unwrap(),
        ],
    );
    assert!(git::status(&project)
        .unwrap()
        .upstream_urls
        .unwrap()
        .push_id
        .is_none());
    assert!(git::sync_preview(&project, true).is_err());
}

#[test]
fn rfc0006_line_origin_preserves_index_trailing_lines_and_rename_sides() {
    let temp = tempfile::tempdir().unwrap();
    let project = repository(temp.path());
    fs::write(project.path.join("first"), "开头\n\n\n").unwrap();
    run(&project.path, &["commit", "-am", "保留末尾空行"]);
    let head = run(&project.path, &["rev-parse", "HEAD"]);
    assert_eq!(
        git::index_line_origin(&project, "first", 3)
            .unwrap()
            .unwrap()
            .commit
            .sha,
        head
    );
    run(&project.path, &["mv", "first", "新名字"]);
    fs::write(project.path.join("新名字"), "另一行\n\n\n").unwrap();
    let diff = git::diff_preview(&project, None, "新名字", "unstaged", Some("first")).unwrap();
    assert_eq!(diff.old_path, "新名字");
    assert_eq!(diff.new_path, "新名字");
    assert!(diff
        .lines
        .iter()
        .any(|line| line.old == Some(3) && line.new == Some(3)));
}
#[test]
fn remembers_only_the_selected_agent_kind() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("settings.json");
    std::fs::write(
        &file,
        r#"{"projects":[],"selected":null,"claudePath":"/opt/Agent Tools/claude"}"#,
    )
    .unwrap();
    let mut settings: crate::workspace::Settings = crate::workspace::load(&file).unwrap();
    assert_eq!(settings.agent_kind, None);
    settings.agent_kind = Some(crate::agent::Kind::Antigravity);
    crate::workspace::save(&file, &settings).unwrap();
    let saved: serde_json::Value = crate::workspace::load(&file).unwrap();
    assert_eq!(saved["agentKind"], "antigravity");
    assert!(saved.get("claudePath").is_none());
    assert!(saved.get("agent").is_none());
}
#[test]
fn recognizes_the_antigravity_login_error() {
    use crate::agent::Kind;

    let stderr = "Error: authentication required. Run 'agy' to log in, then retry.\nerror: authentication failed or timed out";
    assert!(Kind::Antigravity.needs_login(stderr));
    assert!(!Kind::Antigravity.needs_login("authentication failed or timed out"));
    assert!(!Kind::Antigravity.needs_login("context deadline exceeded"));
    assert!(!Kind::Codex.needs_login(stderr));
}

#[test]
fn exact_commit_survives_twelve_matching_branch_names() {
    let temp = tempfile::tempdir().unwrap();
    let project = repository(temp.path());
    let head = run(&project.path, &["rev-parse", "HEAD"]);
    let prefix = &head[..8];
    for index in 0..14 {
        run(
            &project.path,
            &["branch", &format!("test-{prefix}-{index}")],
        );
    }
    let hits = git::search_local(&project, prefix).unwrap();
    assert_eq!(hits.len(), 15);
    assert_eq!(hits[0].commit.as_ref().unwrap().sha, head);
    assert!(hits[1].branch.is_some());
}

#[test]
fn large_patch_clips_long_lines_without_losing_later_rows_or_blocking_git() {
    use std::io::Write;
    let temp = tempfile::tempdir().unwrap();
    let project = repository(temp.path());
    let mut first = fs::File::create(project.path.join("first")).unwrap();
    let chunk = "界".repeat(4096);
    for _ in 0..1024 {
        first.write_all(chunk.as_bytes()).unwrap();
    }
    writeln!(first, "\n下一行").unwrap();
    drop(first);
    let worktree = git::diff_preview(&project, None, "first", "unstaged", None).unwrap();
    assert!(worktree.truncated);
    assert!(worktree.raw.ends_with("\n+下一行"));
    assert_eq!(worktree.lines[1].text, "界".repeat(1199));
    assert_eq!(worktree.lines.last().unwrap().new, Some(2));
    run(&project.path, &["add", "first"]);
    let staged = git::diff_preview(&project, None, "first", "staged", None).unwrap();
    assert!(staged.truncated);
    assert_eq!(staged.raw, worktree.raw);
    run(&project.path, &["commit", "-m", "大文件预览验证"]);
    let head = run(&project.path, &["rev-parse", "HEAD"]);
    let history = git::diff_preview(&project, Some(&head), "first", "", None).unwrap();
    assert!(history.truncated);
    assert_eq!(history.raw, staged.raw);
    assert_eq!(
        git::patch(&project, Some(&head), "first", "").unwrap(),
        history.raw
    );

    fs::write(project.path.join("second"), "多行正文\n".repeat(200_000)).unwrap();
    let many = git::diff_preview(&project, None, "second", "unstaged", None).unwrap();
    assert!(many.truncated);
    assert_eq!(many.raw.lines().count(), 500);
}

#[test]
fn patch_preview_limits_count_unicode_scalars_and_logical_lines() {
    let temp = tempfile::tempdir().unwrap();
    let project = repository(temp.path());
    let file = project.path.join("new.txt");
    for (input, expected, clipped) in [
        ("🌏".repeat(1200) + "\r\n", "🌏".repeat(1200), false),
        ("🌏".repeat(1201) + "\r\n", "🌏".repeat(1200), true),
        ("x\n".repeat(500), "x\n".repeat(499) + "x", false),
        ("x\n".repeat(501), "x\n".repeat(499) + "x", true),
    ] {
        fs::write(&file, input).unwrap();
        let preview = git::diff_preview(&project, None, "new.txt", "untracked", None).unwrap();
        assert_eq!(preview.truncated, clipped);
        assert_eq!(preview.raw, expected);
    }
    fs::write(&file, ("🌏".repeat(1000) + "\n").repeat(34)).unwrap();
    let preview = git::diff_preview(&project, None, "new.txt", "untracked", None).unwrap();
    assert!(preview.truncated);
    assert!(preview.raw.len() <= 131072 && !preview.raw.contains('�'));
}

#[test]
fn malformed_worktrees_never_fall_back_to_folders_or_ancestors() {
    let dir = tempfile::tempdir().unwrap();
    let outer = dir.path().canonicalize().unwrap();
    let inner = outer.join("inner");
    fs::create_dir_all(inner.join(".git")).unwrap();
    let project = Project {
        git_expected: true,
        id: "inner".into(),
        name: "inner".into(),
        path: inner.clone(),
    };
    assert!(workspace::project(&inner).is_err());
    assert!(git::status(&project).is_err());
    repository(&outer);
    fs::create_dir_all(inner.join("nested")).unwrap();
    assert!(workspace::project(&inner.join("nested")).is_err());
    assert!(git::read_at(&inner, &["rev-parse", "--show-toplevel"]).is_err());
    assert!(git::status(&project).is_err());
    assert!(git::child_summary(&project, &Default::default()).is_err());
    fs::remove_dir(inner.join(".git")).unwrap();
    assert!(git::status(&project).is_err());
    assert_eq!(workspace::project(&inner).unwrap(), outer);
    fs::write(inner.join(".git"), "gitdir: not-present\n").unwrap();
    assert!(workspace::project(&inner).is_err());
    assert!(git::status(&project).is_err());
}

#[test]
fn historical_context_refuses_sensitive_names_and_json_before_serialization() {
    for (name, content) in [
        (".env.example", "普通测试文本"),
        ("settings.json", r#"{"api_key":"sample"}"#),
    ] {
        let dir = tempfile::tempdir().unwrap();
        let project = repository(dir.path());
        fs::write(dir.path().join(name), content).unwrap();
        run(dir.path(), &["add", "--", name]);
        run(dir.path(), &["commit", "-qm", "增加合成边界样例"]);
        let head = run(dir.path(), &["rev-parse", "HEAD"]);
        let error = super::agent::commit_context(&project, &head).unwrap_err();
        assert!(error.contains("阻止发送"));
        assert!(!error.contains(content));
    }
}

#[test]
fn ordinary_registered_git_is_not_a_folder_after_marker_loss_even_after_reload() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().canonicalize().unwrap();
    let path = root.join("normal");
    fs::create_dir(&path).unwrap();
    run(&path, &["init", "-q", "-b", "main"]);
    let mut settings = workspace::Settings::default();
    let project = settings.register(path.clone());
    let folder = settings.register(root.clone());
    assert_eq!(git::status(&project).unwrap().kind, "git");
    assert_eq!(git::status(&folder).unwrap().kind, "folder");
    let saved = serde_json::to_value(&settings).unwrap();
    let reloaded: workspace::Settings = serde_json::from_value(saved.clone()).unwrap();
    let mut old = saved;
    for entry in old["projects"].as_array_mut().unwrap() {
        entry.as_object_mut().unwrap().remove("gitExpected");
    }
    let mut legacy: workspace::Settings = serde_json::from_value(old).unwrap();
    legacy.learn_repository_kinds();
    fs::rename(path.join(".git"), root.join("old-metadata")).unwrap();
    for p in [&project, &reloaded.projects[0], &legacy.projects[0]] {
        assert!(git::status(p).is_err());
        assert!(git::child_summary(p, &Default::default()).is_err());
    }
    assert_eq!(git::status(&legacy.projects[1]).unwrap().kind, "folder");
    fs::rename(root.join("old-metadata"), path.join(".git")).unwrap();
    assert_eq!(git::status(&project).unwrap().kind, "git");
}

#[test]
fn failed_scan_revokes_previous_children_and_late_results_cannot_register_them() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().canonicalize().unwrap();
    let parent = root.join("group");
    let child = parent.join("repo");
    fs::create_dir_all(&child).unwrap();
    run(&child, &["init", "-q", "-b", "main"]);
    let mut scans = super::app::ChildScans::default();
    let first = scans.begin("group");
    let scan = workspace::scan_children(&parent).unwrap();
    let late = scan.identities.clone();
    scans.publish("group", &first, scan.identities).unwrap();
    let relative = Path::new("repo");
    assert!(scans.lookup("group", &first, relative).is_ok());
    let failed = scans.begin("group");
    fs::rename(&parent, root.join("moved")).unwrap();
    assert!(workspace::scan_children(&parent).is_err());
    fs::rename(root.join("moved"), &parent).unwrap();
    assert!(scans.lookup("group", &first, relative).is_err());
    assert!(scans.lookup("group", &failed, relative).is_err());
    assert!(scans.publish("group", &first, late).is_err());
    let fresh = scans.begin("group");
    scans
        .publish(
            "group",
            &fresh,
            workspace::scan_children(&parent).unwrap().identities,
        )
        .unwrap();
    assert!(scans.lookup("group", &first, relative).is_err());
    assert!(scans.lookup("group", &fresh, relative).is_ok());
}

#[test]
#[ignore = "需要 GITCONTROL_PERF_REPO 指向大型测试仓库"]
fn perf_history_smoke() {
    use std::time::Instant;
    let path = std::env::var("GITCONTROL_PERF_REPO")
        .expect("设置 GITCONTROL_PERF_REPO 后运行此性能基准");
    let project = Project {
        git_expected: true,
        id: "perf".into(),
        path: path.into(),
        name: "Perf".into(),
    };
    let status = git::status(&project).unwrap();
    let mut tips: Vec<String> = Vec::new();
    if let Some(head) = status.head {
        tips.push(head);
    }
    tips.extend(status.local.iter().map(|branch| branch.oid.clone()));
    tips.extend(status.tracking.iter().map(|branch| branch.oid.clone()));
    tips.sort();
    tips.dedup();
    let branches = status.local.len() + status.tracking.len();
    let started = Instant::now();
    let all = git::history(&project, &tips).unwrap();
    println!(
        "perf history full: {} commits, {} refs, {:?}",
        all.len(),
        branches,
        started.elapsed()
    );
    let started = Instant::now();
    let snapshot = git::history_snapshot(&project, &tips).unwrap();
    println!(
        "perf history snapshot: {} commits, {:?}",
        snapshot.len(),
        started.elapsed()
    );
    for (label, skip) in [("page1", 0usize), ("page2", 200), ("page10", 1800)] {
        let started = Instant::now();
        let page = git::history_page(&project, &tips, skip, 200).unwrap();
        println!(
            "perf history {}: {} commits, has_more={}, {:?}",
            label,
            page.commits.len(),
            page.has_more,
            started.elapsed()
        );
        let started = Instant::now();
        let page =
            git::history_page_from_oids(&project, &snapshot, skip, 200).unwrap();
        println!(
            "perf history cached {}: {} commits, has_more={}, {:?}",
            label,
            page.commits.len(),
            page.has_more,
            started.elapsed()
        );
    }
    let started = Instant::now();
    let mut skip = 0usize;
    let mut total = 0usize;
    loop {
        let page = git::history_page(&project, &tips, skip, 200).unwrap();
        total += page.commits.len();
        skip += page.commits.len();
        if !page.has_more || page.commits.is_empty() {
            break;
        }
    }
    println!(
        "perf history all pages: {} commits, {:?}",
        total,
        started.elapsed()
    );
}
