use super::*;
use Kind::*;

fn init(path: PathBuf) -> Project {
    fs::create_dir_all(&path).unwrap();
    let p = Project {
        git_expected: true,
        id: uuid::Uuid::new_v4().to_string(),
        name: "fixture".into(),
        path: path.canonicalize().unwrap(),
    };
    run(&p, &["init", "-b", "main"]).unwrap();
    for (key, value) in [
        ("user.name", "GitControl Test"),
        ("user.email", "gitcontrol@example.invalid"),
        ("commit.gpgsign", "false"),
        ("core.hooksPath", "/dev/null"),
    ] {
        run(&p, &["config", key, value]).unwrap();
    }
    p
}

fn repo() -> (tempfile::TempDir, Project) {
    let dir = tempfile::tempdir().unwrap();
    let p = init(dir.path().join("source"));
    commit(&p, "base", "one");
    (dir, p)
}

fn commit(p: &Project, path: &str, content: &str) -> String {
    fs::write(p.path.join(path), content).unwrap();
    run(p, &["add", "--", path]).unwrap();
    run(p, &["commit", "-m", content]).unwrap();
    oid(p, "HEAD")
}

fn oid(p: &Project, reference: &str) -> String {
    run(p, &["rev-parse", "--verify", reference]).unwrap()
}

fn op(kind: Kind, target: &str, name: &str) -> Operation {
    Operation {
        kind,
        target: target.into(),
        name: name.into(),
    }
}

fn apply(p: &Project, kind: Kind, target: &str, name: &str) -> Result<String> {
    let ticket = preview(p, op(kind, target, name))?;
    execute(p, take_ticket(p, &ticket.token)?)
}

#[test]
fn branch_lifecycle_and_recovery() {
    let (_dir, p) = repo();
    let base = oid(&p, "HEAD");
    apply(&p, Create, "", "dev/ui").unwrap();
    apply(&p, Switch, "dev/ui", "").unwrap();
    apply(&p, Rename, "dev/ui", "dev/new").unwrap();
    assert_eq!(git::status(&p).unwrap().branch.as_deref(), Some("dev/new"));
    assert!(apply(&p, Delete, "dev/new", "").is_err());
    apply(&p, Switch, "main", "").unwrap();
    apply(&p, Delete, "dev/new", "").unwrap();
    let inventory = inventory(&p, true).unwrap();
    assert!(!inventory.log.is_empty());
    let point = inventory
        .points
        .iter()
        .find(|v| v.key.ends_with("/branch"))
        .unwrap();
    apply(&p, Recover, &point.oid, "restored").unwrap();
    assert_eq!(oid(&p, "refs/heads/restored"), base);
}

#[test]
fn stale_replay_and_invalid_input() {
    let (_dir, p) = repo();
    for bad in ["../x", "-a", "HEAD", "a:b", "a\nb", "@{-1}", "x.lock"] {
        assert!(preview(&p, op(Create, "", bad)).is_err());
    }
    assert!(preview(&p, op(Pick, "HEAD~1", "")).is_err());
    let req = op(Create, "", "dev");
    let old = preview(&p, req.clone()).unwrap();
    let ticket = preview(&p, req).unwrap();
    assert!(take_ticket(&p, &old.token).is_err());
    let valid = take_ticket(&p, &ticket.token).unwrap();
    assert!(take_ticket(&p, &ticket.token).is_err());
    fs::write(p.path.join("new"), "changed").unwrap();
    assert_eq!(execute(&p, valid), Err(STALE.into()));
    assert!(run(&p, &["rev-parse", "--verify", "refs/heads/dev"]).is_err());
    let stash = preview(&p, op(SaveStash, "", "")).unwrap();
    fs::write(p.path.join("new"), "updated after preview").unwrap();
    assert_eq!(
        execute(&p, take_ticket(&p, &stash.token).unwrap()),
        Err(STALE.into())
    );
}

#[test]
fn stash_keeps_index_untracked_and_recovery() {
    let (_dir, p) = repo();
    fs::write(p.path.join("base"), "staged").unwrap();
    run(&p, &["add", "base"]).unwrap();
    fs::write(p.path.join("untracked"), "local").unwrap();
    apply(&p, SaveStash, "", "draft").unwrap();
    assert_eq!(git::status(&p).unwrap().files, vec![]);
    apply(&p, ApplyStash, "stash@{0}", "").unwrap();
    assert_eq!(run(&p, &["show", ":base"]).unwrap(), "staged");
    assert!(p.path.join("untracked").is_file());
    apply(&p, SaveStash, "", "new").unwrap();
    let pending = preview(&p, op(DropStash, "stash@{0}", "")).unwrap();
    run(&p, &["stash", "drop", "stash@{0}"]).unwrap();
    assert_eq!(
        execute(&p, take_ticket(&p, &pending.token).unwrap()),
        Err(STALE.into())
    );
    apply(&p, DropStash, "stash@{0}", "").unwrap();
    let info = inventory(&p, true).unwrap();
    assert!(info.stashes.is_empty());
    let point = info
        .points
        .iter()
        .find(|p| p.key.ends_with("/stash"))
        .unwrap();
    apply(&p, RecoverStash, &point.key, "").unwrap();
    assert_eq!(run(&p, &["show", ":base"]).unwrap(), "staged");
    assert_eq!(
        fs::read_to_string(p.path.join("untracked")).unwrap(),
        "local"
    );
}

#[test]
fn deleted_tag_recovers_exact_annotated_object() {
    let (_dir, p) = repo();
    apply(&p, Tag, "", "v1").unwrap();
    assert_eq!(oid(&p, "refs/tags/v1"), oid(&p, "HEAD"));
    run(&p, &["tag", "-a", "v2", "-m", "annotated"]).unwrap();
    let original = oid(&p, "refs/tags/v2");
    apply(&p, DeleteTag, "v2", "").unwrap();
    let info = inventory(&p, true).unwrap();
    apply(&p, RecoverTag, &info.points[0].key, "v2").unwrap();
    assert_eq!(oid(&p, "refs/tags/v2"), original);
}

#[test]
fn worktrees_reject_bad_paths_registration_and_ignored_files() {
    let (_dir, p) = repo();
    run(&p, &["branch", "wt"]).unwrap();
    for path in ["../escape", "/tmp/escape", "invalid/path", ".git", "source"] {
        assert!(preview(&p, op(AddTree, "wt", path)).is_err());
    }
    let parent = p.path.parent().unwrap();
    std::os::unix::fs::symlink(parent.join("absent"), parent.join("link")).unwrap();
    assert!(preview(&p, op(AddTree, "wt", "link")).is_err());
    apply(&p, AddTree, "wt", "other checkout").unwrap();
    let other = parent.join("other checkout");
    let path = other.to_str().unwrap();
    let remove = op(RemoveTree, path, "");
    let mut settings = Settings::default();
    settings.projects.push(Project {
        path: other.clone(),
        ..p.clone()
    });
    assert!(protect_projects(&settings, &remove).is_err());
    assert!(preview(&p, op(RemoveTree, p.path.to_str().unwrap(), "")).is_err());
    let ticket = preview(&p, remove).unwrap();
    fs::write(p.path.join(".git/info/exclude"), "local.env\n").unwrap();
    fs::write(other.join("local.env"), "local").unwrap();
    assert!(execute(&p, take_ticket(&p, &ticket.token).unwrap()).is_err());
    assert!(other.join("local.env").is_file());
    fs::remove_file(other.join("local.env")).unwrap();
    apply(&p, RemoveTree, path, "").unwrap();
    assert!(!other.exists());
    assert_eq!(oid(&p, "refs/heads/wt"), oid(&p, "HEAD"));
}

#[test]
fn rebase_merge_cherry_pick_and_soft_undo() {
    let (_dir, p) = repo();
    run(&p, &["switch", "-c", "feature"]).unwrap();
    let original = commit(&p, "feat", "feature");
    run(&p, &["switch", "main"]).unwrap();
    let main = commit(&p, "main", "change");
    apply(&p, Pick, &original, "").unwrap();
    let picked = oid(&p, "HEAD");
    apply(&p, Undo, "", "").unwrap();
    assert_eq!(oid(&p, "HEAD"), main);
    assert_eq!(run(&p, &["show", ":feat"]).unwrap(), "feature");
    assert!(inventory(&p, true)
        .unwrap()
        .points
        .iter()
        .any(|e| e.oid == picked));
    run(&p, &["stash", "push"]).unwrap();
    run(&p, &["switch", "feature"]).unwrap();
    apply(&p, Rebase, "refs/heads/main", "").unwrap();
    assert_eq!(oid(&p, "HEAD^"), main);
    run(&p, &["switch", "main"]).unwrap();
    apply(&p, Merge, "refs/heads/feature", "").unwrap();
    assert_eq!(oid(&p, "HEAD"), oid(&p, "feature"));
}

#[test]
fn merge_conflict_blocks_writes_and_explains_abort() {
    let (_dir, p) = repo();
    run(&p, &["switch", "-c", "feature"]).unwrap();
    commit(&p, "base", "feature");
    run(&p, &["switch", "main"]).unwrap();
    let before = commit(&p, "base", "main");
    assert!(apply(&p, Merge, "refs/heads/feature", "")
        .unwrap_err()
        .contains("git merge --abort"));
    assert!(preview(&p, op(Create, "", "blocked")).is_err());
    run(&p, &["merge", "--abort"]).unwrap();
    assert_eq!(oid(&p, "HEAD"), before);
}

#[test]
fn fetch_and_ff_pull_pin_remote_and_reject_divergence() {
    let (dir, p) = repo();
    let other = init(dir.path().join("remote"));
    run(
        &p,
        &["remote", "add", "origin", other.path.to_str().unwrap()],
    )
    .unwrap();
    run(
        &other,
        &["pull", "--ff-only", p.path.to_str().unwrap(), "main"],
    )
    .unwrap();
    run(&p, &["fetch", "origin"]).unwrap();
    run(&p, &["branch", "--set-upstream-to=origin/main", "main"]).unwrap();
    let incoming = commit(&other, "incoming", "remote");
    apply(&p, Fetch, "origin", "").unwrap();
    assert_eq!(oid(&p, "origin/main"), incoming);
    let expected = oid(&p, "HEAD");
    let ticket = preview(&p, op(Pull, "", "")).unwrap();
    let next = commit(&other, "second", "second");
    assert_eq!(
        execute(&p, take_ticket(&p, &ticket.token).unwrap()),
        Err(STALE.into())
    );
    assert_eq!(oid(&p, "HEAD"), expected);
    apply(&p, Pull, "", "").unwrap();
    assert_eq!(oid(&p, "HEAD"), next);
    commit(&other, "remote", "diverged");
    let local = commit(&p, "local", "diverged");
    assert!(apply(&p, Pull, "", "").is_err());
    assert_eq!(oid(&p, "HEAD"), local);
}

#[test]
fn rebase_refuses_to_overwrite_ignored_local_files() {
    let (_dir, p) = repo();
    run(&p, &["switch", "-c", "feature"]).unwrap();
    commit(&p, "local.env", "tracked");
    run(&p, &["switch", "main"]).unwrap();
    fs::write(p.path.join(".git/info/exclude"), "local.env\n").unwrap();
    fs::write(p.path.join("local.env"), "local").unwrap();
    assert!(apply(&p, Rebase, "refs/heads/feature", "")
        .unwrap_err()
        .contains("忽略"));
    assert_eq!(
        fs::read_to_string(p.path.join("local.env")).unwrap(),
        "local"
    );
}

#[test]
fn checkout_after_plan_recheck_prevents_undo() {
    use std::os::unix::fs::PermissionsExt;
    let (_dir, p) = repo();
    let head = commit(&p, "second", "second");
    run(&p, &["branch", "other"]).unwrap();
    let hooks = p.path.join(".git/hooks");
    fs::create_dir_all(&hooks).unwrap();
    let hook = hooks.join("reference-transaction");
    fs::write(&hook,"#!/bin/sh\nif [ \"$1\" = committed ] && grep -q 'refs/gitcontrol/restore/' ; then printf 'ref: refs/heads/other\\n' > .git/HEAD; fi\nexit 0\n").unwrap();
    fs::set_permissions(&hook, fs::Permissions::from_mode(0o700)).unwrap();
    run(&p, &["config", "core.hooksPath", hooks.to_str().unwrap()]).unwrap();
    assert_eq!(apply(&p, Undo, "", ""), Err(STALE.into()));
    assert_eq!(oid(&p, "refs/heads/other"), head);
    assert_eq!(oid(&p, "refs/heads/main"), head);
}

fn ignored_file(p: &Project) {
    fs::write(p.path.join(".git/info/exclude"), "local.env\n").unwrap();
    fs::write(p.path.join("local.env"), "private").unwrap();
}

fn assert_ignored_survives(p: &Project, kind: Kind, target: &str) {
    let before = oid(p, "HEAD");
    let result = apply(p, kind, target, "");
    assert_eq!(
        fs::read_to_string(p.path.join("local.env")).ok().as_deref(),
        Some("private")
    );
    assert!(result.unwrap_err().contains("忽略"));
    assert_eq!(oid(p, "HEAD"), before);
}

#[test]
fn ignored_guard_diverged_merge() {
    let (_dir, p) = repo();
    run(&p, &["switch", "-c", "feature"]).unwrap();
    commit(&p, "local.env", "tracked");
    run(&p, &["switch", "main"]).unwrap();
    commit(&p, "other", "main");
    ignored_file(&p);
    assert_ignored_survives(&p, Merge, "refs/heads/feature");
}

#[test]
fn ignored_guard_rebase_intermediate_path() {
    let (_dir, p) = repo();
    run(&p, &["switch", "-c", "feature"]).unwrap();
    commit(&p, "other", "feature");
    run(&p, &["switch", "main"]).unwrap();
    commit(&p, "local.env", "tracked");
    run(&p, &["rm", "local.env"]).unwrap();
    run(&p, &["commit", "-m", "remove local"]).unwrap();
    ignored_file(&p);
    assert_ignored_survives(&p, Rebase, "refs/heads/feature");
}

#[test]
fn ignored_guard_staged_deletion_stash() {
    let (_dir, p) = repo();
    commit(&p, "local.env", "tracked");
    run(&p, &["rm", "local.env"]).unwrap();
    ignored_file(&p);
    assert_ignored_survives(&p, SaveStash, "");
    assert!(inventory(&p, false).unwrap().stashes.is_empty());
    assert_eq!(
        run(&p, &["diff", "--cached", "--name-status"]).unwrap(),
        "D\tlocal.env"
    );
}

#[test]
fn ignored_guard_rechecks_after_checkpoint_hook() {
    use std::os::unix::fs::PermissionsExt;
    let (_dir, p) = repo();
    run(&p, &["switch", "-c", "feature"]).unwrap();
    commit(&p, "local.env", "tracked");
    run(&p, &["switch", "main"]).unwrap();
    commit(&p, "other", "main");
    fs::write(p.path.join(".git/info/exclude"), "local.env\n").unwrap();
    let hooks = p.path.join(".git/hooks");
    fs::create_dir_all(&hooks).unwrap();
    let hook = hooks.join("reference-transaction");
    fs::write(&hook, "#!/bin/sh\nif [ \"$1\" = committed ] && grep -q 'refs/gitcontrol/restore/'; then printf private >local.env; fi\nexit 0\n").unwrap();
    fs::set_permissions(&hook, fs::Permissions::from_mode(0o700)).unwrap();
    run(&p, &["config", "core.hooksPath", hooks.to_str().unwrap()]).unwrap();
    assert!(!p.path.join("local.env").exists());
    assert_ignored_survives(&p, Merge, "refs/heads/feature");
}

#[test]
fn ignored_guard_rechecks_unknown_remote_tree_after_fetch() {
    let (dir, p) = repo();
    let other = init(dir.path().join("remote"));
    run(
        &p,
        &["remote", "add", "origin", other.path.to_str().unwrap()],
    )
    .unwrap();
    run(
        &other,
        &["pull", "--ff-only", p.path.to_str().unwrap(), "main"],
    )
    .unwrap();
    run(&p, &["fetch", "origin"]).unwrap();
    run(&p, &["branch", "--set-upstream-to=origin/main", "main"]).unwrap();
    let incoming = commit(&other, "local.env", "tracked");
    ignored_file(&p);
    assert!(run(&p, &["cat-file", "-e", &incoming]).is_err());
    assert_ignored_survives(&p, Pull, "");
    assert_eq!(oid(&p, "origin/main"), incoming);
}

#[test]
fn ignored_guard_checks_untracked_stash_parent() {
    let (_dir, p) = repo();
    fs::write(p.path.join("local.env"), "stash copy").unwrap();
    apply(&p, SaveStash, "", "before ignore").unwrap();
    ignored_file(&p);
    assert_ignored_survives(&p, ApplyStash, "stash@{0}");
    assert_eq!(
        run(&p, &["show", "stash@{0}^3:local.env"]).unwrap(),
        "stash copy"
    );
}

#[test]
fn skipped_index_guard_stash_preserves_invisible_edits() {
    let (_dir, p) = repo();
    commit(&p, "b", "two");
    run(&p, &["update-index", "--assume-unchanged", "base"]).unwrap();
    fs::write(p.path.join("base"), "private edit").unwrap();
    fs::write(p.path.join("b"), "visible edit").unwrap();
    let result = apply(&p, SaveStash, "", "draft");
    assert_eq!(
        fs::read_to_string(p.path.join("base")).unwrap(),
        "private edit"
    );
    assert_eq!(
        fs::read_to_string(p.path.join("b")).unwrap(),
        "visible edit"
    );
    assert!(result.unwrap_err().contains("assume-unchanged"));
    assert!(inventory(&p, false).unwrap().stashes.is_empty());
}

#[test]
fn skipped_index_guard_rejects_skip_worktree_after_preview() {
    let (_dir, p) = repo();
    commit(&p, "b", "two");
    fs::write(p.path.join("b"), "visible edit").unwrap();
    let ticket = preview(&p, op(SaveStash, "", "draft")).unwrap();
    run(&p, &["update-index", "--skip-worktree", "base"]).unwrap();
    fs::write(p.path.join("base"), "local edit").unwrap();
    let result = execute(&p, take_ticket(&p, &ticket.token).unwrap());
    assert!(result.unwrap_err().contains("skip-worktree"));
    assert_eq!(
        fs::read_to_string(p.path.join("base")).unwrap(),
        "local edit"
    );
    assert_eq!(
        fs::read_to_string(p.path.join("b")).unwrap(),
        "visible edit"
    );
    assert!(inventory(&p, false).unwrap().stashes.is_empty());
}

#[test]
fn skipped_index_guard_detects_flag_added_by_checkpoint_hook() {
    use std::os::unix::fs::PermissionsExt;
    let (_dir, p) = repo();
    run(&p, &["switch", "-c", "feature"]).unwrap();
    commit(&p, "base", "feature");
    run(&p, &["switch", "main"]).unwrap();
    let hooks = p.path.join(".git/hooks");
    fs::create_dir_all(&hooks).unwrap();
    let hook = hooks.join("reference-transaction");
    fs::write(
        &hook,
        r#"#!/bin/sh
if [ "$1" = committed ] && grep -q 'refs/gitcontrol/restore/'; then
    git -c core.hooksPath=/dev/null update-index --assume-unchanged base
    printf private >base
fi
exit 0
"#,
    )
    .unwrap();
    fs::set_permissions(&hook, fs::Permissions::from_mode(0o700)).unwrap();
    run(&p, &["config", "core.hooksPath", hooks.to_str().unwrap()]).unwrap();
    assert!(apply(&p, Switch, "feature", "")
        .unwrap_err()
        .contains("assume-unchanged"));
    assert_eq!(fs::read_to_string(p.path.join("base")).unwrap(), "private");
    assert_eq!(git::status(&p).unwrap().branch.as_deref(), Some("main"));
}
