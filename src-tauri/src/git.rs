use crate::workspace::Project;
use serde::{Deserialize, Serialize};
use std::{
    collections::{BTreeMap, HashSet},
    ffi::OsString,
    fs,
    io::{self, BufRead, BufReader, Read, Seek, Write},
    os::unix::process::CommandExt,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    thread,
    time::{Duration, Instant},
};

pub(crate) fn tool_path() -> OsString {
    let mut dirs: Vec<_> = std::env::var_os("PATH")
        .map(|s| std::env::split_paths(&s).collect())
        .unwrap_or_default();
    if let Some(home) = std::env::var_os("HOME").map(PathBuf::from) {
        dirs.extend([
            home.join(".local/bin"),
            home.join("bin"),
            home.join(".cargo/bin"),
        ]);
    }
    dirs.extend(
        [
            "/opt/homebrew/bin",
            "/usr/local/bin",
            "/usr/bin",
            "/bin",
            "/usr/sbin",
            "/sbin",
        ]
        .map(PathBuf::from),
    );
    std::env::join_paths(dirs).unwrap_or_else(|_| "/usr/bin:/bin".into())
}

pub fn command(program: impl AsRef<std::ffi::OsStr>, path: &Path) -> Command {
    let mut cmd = Command::new(program);
    cmd.current_dir(path)
        .env("PATH", tool_path())
        .env("LC_ALL", "en_US.UTF-8");
    for var in [
        "GIT_DIR",
        "GIT_COMMON_DIR",
        "GIT_WORK_TREE",
        "GIT_INDEX_FILE",
        "GIT_NAMESPACE",
        "GIT_ALTERNATE_OBJECT_DIRECTORIES",
        "GIT_OBJECT_DIRECTORY",
    ] {
        cmd.env_remove(var);
    }
    cmd
}

pub(crate) fn git_cmd(path: &Path) -> Command {
    let mut cmd = command("git", path);
    // A missing or damaged .git must never redirect a command to a containing repository.
    let canonical = path.canonicalize().unwrap_or_else(|_| path.to_owned());
    if let Some(parent) = canonical.parent() {
        if let Ok(ceiling) = std::env::join_paths([parent]) {
            cmd.env("GIT_CEILING_DIRECTORIES", ceiling);
        } else {
            // Git splits a ceiling on colons. Use an explicit marker for such project paths.
            cmd.env("GIT_DIR", canonical.join(".git")).env("GIT_WORK_TREE", &canonical);
        }
    }
    cmd.env("GIT_TERMINAL_PROMPT", "0")
        .env("GCM_INTERACTIVE", "Never")
        .env("GIT_NO_REPLACE_OBJECTS", "1")
        .env("GIT_NO_LAZY_FETCH", "1")
        .args([
            "--literal-pathspecs",
            "-c",
            "core.quotepath=false",
            "-c",
            "color.ui=false",
        ]);
    cmd
}

pub(crate) fn output(cmd: Command, timeout: u64) -> Result<String, String> {
    run_git(cmd, timeout, Stdio::null(), read_full).map(|(text, _)| text)
}

// Validate the exit status without buffering or exposing potentially large index listings.
pub(crate) fn check_silently(cmd:Command)->Result<(),String>{
    run_git(cmd,15,Stdio::null(),|input|{
        io::copy(input,&mut io::sink())?;
        Ok((String::new(),false))
    }).map(|_|())
}

fn output_with_input(cmd: Command, timeout: u64, input: &str) -> Result<String, String> {
    // File-backed stdin lets Git read large batches without blocking the timeout loop.
    let mut file = tempfile::tempfile().map_err(|e| e.to_string())?;
    file.write_all(input.as_bytes())
        .and_then(|_| file.rewind())
        .map_err(|e| e.to_string())?;
    run_git(cmd, timeout, Stdio::from(file), read_full).map(|(text, _)| text)
}

fn read_full(stream: &mut dyn Read) -> io::Result<(String, bool)> {
    let mut bytes = Vec::new();
    stream.read_to_end(&mut bytes)?;
    Ok((String::from_utf8_lossy(&bytes).into_owned(), false))
}

fn run_git(
    mut cmd: Command,
    timeout: u64,
    input: Stdio,
    drain: fn(&mut dyn Read) -> io::Result<(String, bool)>,
) -> Result<(String, bool), String> {
    let mut child = cmd
        .stdin(input)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .process_group(0)
        .spawn()
        .map_err(|e| e.to_string())?;
    let mut stdout = child.stdout.take().unwrap();
    let mut stderr = child.stderr.take().unwrap();
    let out = thread::spawn(move || drain(&mut stdout));
    let err = thread::spawn(move || drain(&mut stderr));
    let start = Instant::now();
    let mut delay = Duration::from_micros(200);
    let max_delay = Duration::from_millis(12);
    let status = loop {
        if let Some(code) = child.try_wait().map_err(|e| e.to_string())? {
            break code;
        }
        if start.elapsed() >= Duration::from_secs(timeout) {
            unsafe {
                libc::kill(-(child.id() as i32), libc::SIGKILL);
            }
            let _ = child.wait();
            return Err("Git 命令超时。".into());
        }
        thread::sleep(delay);
        delay = (delay * 2).min(max_delay);
    };
    let (text, truncated) = out
        .join()
        .map_err(|_| "Git 输出读取失败")?
        .map_err(|e| e.to_string())?;
    let (errors, _) = err
        .join()
        .map_err(|_| "Git 错误输出读取失败")?
        .map_err(|e| e.to_string())?;
    if status.success() {
        Ok((text, truncated))
    } else {
        let detail = if errors.trim().is_empty() {
            text.trim().to_string()
        } else {
            errors.trim().to_string()
        };
        Err(if detail.is_empty() {
            format!("Git 退出状态 {status}")
        } else {
            detail
        })
    }
}

pub fn read_at(path: &Path, args: &[&str]) -> Result<String, String> {
    let mut cmd = git_cmd(path);
    cmd.arg("--no-optional-locks").args(args);
    output(cmd, 15).map(|s| s.trim_end_matches(['\r', '\n']).to_owned())
}
fn read(project: &Project, args: &[&str]) -> Result<String, String> {
    read_at(&project.path, args)
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
pub struct Change {
    pub path: String,
    pub old: Option<String>,
    pub group: String,
    pub code: String,
    pub stamp: String,
}
#[derive(Clone, Deserialize, Serialize)]
pub struct Branch {
    pub name: String,
    pub oid: String,
    pub remote: String,
    pub upstream: String,
    pub merge: String,
}
#[derive(Clone, Deserialize, Serialize)]
pub struct Tag {
    pub name: String,
    // The graph uses commit IDs. Tags on trees and blobs have no graph row.
    pub oid: Option<String>,
    pub unavailable: bool,
}
#[derive(Clone, Deserialize, Serialize)]
pub struct UpstreamUrls {
    pub fetch_id: Option<String>,
    pub push_id: Option<String>,
}

#[derive(Clone, Deserialize, Serialize)]
pub struct Status {
    pub kind: String,
    #[serde(default)]
    pub operation_in_progress: bool,
    pub branch: Option<String>,
    pub head: Option<String>,
    pub files: Vec<Change>,
    pub local: Vec<Branch>,
    pub tracking: Vec<Branch>,
    pub tags: Vec<Tag>,
    pub tags_error: Option<String>,
    pub remotes: Vec<String>,
    #[serde(default)]
    pub upstream_urls: Option<UpstreamUrls>,
}

fn file_stamp(path: &Path) -> String {
    use std::os::unix::fs::MetadataExt;
    fs::symlink_metadata(path)
        .map(|m| {
            format!(
                "{}:{}:{}:{}:{}:{}",
                m.ino(),
                m.mode(),
                m.len(),
                m.mtime(),
                m.mtime_nsec(),
                m.ctime_nsec()
            )
        })
        .unwrap_or_default()
}
fn parse_branch_groups(text: &str) -> (Vec<Branch>, Vec<Branch>) {
    let mut local = Vec::new();
    let mut tracking = Vec::new();
    for line in text.lines() {
        let cols: Vec<_> = line.split('\0').collect();
        if cols.len() != 6 || !cols[5].is_empty() {
            continue;
        }
        let (is_local, name) = if let Some(name) = cols[0].strip_prefix("refs/heads/") {
            (true, name)
        } else if let Some(name) = cols[0].strip_prefix("refs/remotes/") {
            (false, name)
        } else {
            continue;
        };
        let branch = Branch {
            name: name.into(),
            oid: cols[1].into(),
            remote: cols[2].into(),
            merge: cols[3].into(),
            upstream: cols[4].into(),
        };
        if is_local {
            local.push(branch);
        } else {
            tracking.push(branch);
        }
    }
    (local, tracking)
}
fn parse_branches(text: &str) -> Vec<Branch> {
    let (mut local, tracking) = parse_branch_groups(text);
    local.extend(tracking);
    local
}
fn read_tags(project: &Project) -> Result<Vec<Tag>, String> {
    let invalid = || "无法读取 Git 标签。".to_owned();
    let fast_format = "--format=%(refname:strip=2)%00%(objectname)%00%(objecttype)%00%(*objectname)%00%(*objecttype)";
    // Healthy repositories resolve and peel all tags in one call. If any tag object is missing,
    // git for-each-ref fails when asked for %(objecttype), so fall back to batch-check.
    let (refs, inline_types) = match read(project, &["for-each-ref", fast_format, "refs/tags"]) {
        Ok(refs) => (refs, true),
        Err(_) => (
            read(
                project,
                &["for-each-ref", "--format=%(refname:strip=2)%00%(objectname)", "refs/tags"],
            )?,
            false,
        ),
    };
    let mut tags = Vec::new();
    let mut pending = Vec::new();
    let mut input = String::new();
    for line in refs.lines() {
        let (name, oid, kind, peeled_oid, peeled_kind) = if inline_types {
            let mut cols = line.splitn(5, '\0');
            (
                cols.next().ok_or_else(invalid)?,
                cols.next().ok_or_else(invalid)?,
                cols.next().ok_or_else(invalid)?,
                cols.next().ok_or_else(invalid)?,
                cols.next().ok_or_else(invalid)?,
            )
        } else {
            let (name, oid) = line.split_once('\0').ok_or_else(invalid)?;
            (name, oid, "", "", "")
        };
        if !valid_oid(oid) {
            return Err(invalid());
        }
        match (kind, peeled_kind) {
            ("commit", _) => tags.push(Tag {
                name: name.to_owned(),
                oid: Some(oid.to_owned()),
                unavailable: false,
            }),
            ("tree" | "blob", _) => tags.push(Tag {
                name: name.to_owned(),
                oid: None,
                unavailable: false,
            }),
            ("tag", "commit") if valid_oid(peeled_oid) => tags.push(Tag {
                name: name.to_owned(),
                oid: Some(peeled_oid.to_owned()),
                unavailable: false,
            }),
            ("tag", "tree" | "blob") if valid_oid(peeled_oid) => tags.push(Tag {
                name: name.to_owned(),
                oid: None,
                unavailable: false,
            }),
            _ => {
                // Missing objects or tags that could not be peeled inline are verified via cat-file.
                let idx = tags.len();
                tags.push(Tag {
                    name: name.to_owned(),
                    oid: None,
                    unavailable: true,
                });
                pending.push(idx);
                input.push_str(oid);
                input.push_str("^{}\n");
            }
        }
    }
    if pending.is_empty() {
        return Ok(tags);
    }

    let mut cmd = git_cmd(&project.path);
    cmd.args(["cat-file", "--batch-check=%(objectname) %(objecttype)"]);
    let output = output_with_input(cmd, 15, &input)?;
    let targets = output.lines();
    if targets.clone().count() != pending.len() {
        return Err(invalid());
    }
    for (idx, target) in pending.into_iter().zip(targets) {
        let (oid, kind) = target.split_once(' ').ok_or_else(invalid)?;
        let (oid, unavailable) = match kind {
            "commit" if valid_oid(oid) => (Some(oid.to_owned()), false),
            "tree" | "blob" if valid_oid(oid) => (None, false),
            "missing" => (None, true),
            _ => return Err(invalid()),
        };
        tags[idx].oid = oid;
        tags[idx].unavailable = unavailable;
    }
    Ok(tags)
}

pub fn status(project: &Project) -> Result<Status, String> {
    status_with_tags(project, true)
}

fn worktree_git_dir(project: &Project) -> Result<PathBuf, String> {
    let dir = project.path.join(".git");
    if dir.is_dir() {
        return Ok(dir);
    }
    // Linked worktrees and submodules keep their operation markers elsewhere.
    read(project, &["rev-parse", "--absolute-git-dir"]).map(PathBuf::from)
}

fn operation_in_progress(git_dir: &Path) -> bool {
    [
        "MERGE_HEAD",
        "CHERRY_PICK_HEAD",
        "REVERT_HEAD",
        "rebase-merge",
        "rebase-apply",
        "sequencer",
    ]
    .iter()
    .any(|marker| git_dir.join(marker).exists())
}

fn status_with_tags(project: &Project, include_tags: bool) -> Result<Status, String> {
    if !project.path.is_dir() {
        return Err("项目目录已移动或不可访问。".into());
    }
    let mut status = Status {
        kind: "git".into(),
        operation_in_progress: false,
        branch: None,
        head: None,
        files: vec![],
        local: vec![],
        tracking: vec![],
        tags: vec![],
        tags_error: None,
        remotes: vec![],
        upstream_urls: None,
    };
    let path = project.path.canonicalize().map_err(|e| e.to_string())?;
    match crate::workspace::worktree_root(&path)? {
        None if project.git_expected => return Err("已登记仓库缺少 .git，请检查目录或重新登记。".into()),
        None => {
            status.kind = "folder".into();
            return Ok(status);
        }
        Some(root) if root != path => {
            return Err("项目已不是独立仓库，已停止读取外层仓库。".into());
        }
        _ => {}
    }
    let raw = read(
        project,
        &[
            "status",
            "--porcelain=v2",
            "-z",
            "--branch",
            "--untracked-files=all",
        ],
    )?;
    status.operation_in_progress = operation_in_progress(&worktree_git_dir(project)?);
    let mut records = raw.split('\0');
    while let Some(line) = records.next() {
        if let Some(b) = line.strip_prefix("# branch.head ") {
            if b != "(detached)" {
                status.branch = Some(b.into());
            }
            continue;
        }
        if let Some(oid) = line.strip_prefix("# branch.oid ") {
            if oid != "(initial)" {
                status.head = Some(oid.into());
            }
            continue;
        }
        if let Some(path) = line.strip_prefix("? ") {
            status.files.push(Change {
                path: path.into(),
                old: None,
                group: "untracked".into(),
                code: "?".into(),
                stamp: file_stamp(&project.path.join(path)),
            });
            continue;
        }
        let prefix = match line.as_bytes().first() {
            Some(b'1') => 9,
            Some(b'2') => 10,
            Some(b'u') => 11,
            _ => continue,
        };
        let fields: Vec<_> = line.splitn(prefix, ' ').collect();
        if fields.len() != prefix {
            continue;
        }
        let path = fields[prefix - 1];
        let old = if prefix == 10 {
            records.next().map(str::to_owned)
        } else {
            None
        };
        let flags = fields[1].as_bytes();
        if flags.len() != 2 {
            continue;
        }
        let groups = if prefix == 11 {
            vec![("conflict", b'U')]
        } else {
            vec![("staged", flags[0]), ("unstaged", flags[1])]
        };
        for (group, code) in groups {
            if code == b'.' {
                continue;
            }
            let stamp = if group == "staged" {
                fields[..prefix - 1].join(" ")
            } else {
                format!(
                    "{} {}",
                    fields[..prefix - 1].join(" "),
                    file_stamp(&project.path.join(path))
                )
            };
            status.files.push(Change {
                path: path.into(),
                // In an RM record only the index renamed the file. The worktree edited its new path.
                old: match code {
                    b'R' | b'C' => old.clone(),
                    _ => None,
                },
                group: group.into(),
                code: (code as char).to_string(),
                stamp,
            });
        }
    }
    let format="--format=%(refname)%00%(objectname)%00%(upstream:remotename)%00%(upstream:remoteref)%00%(upstream:short)%00%(symref)";
    let (local, tracking) = parse_branch_groups(&read(
        project,
        &["for-each-ref", format, "refs/heads", "refs/remotes"],
    )?);
    status.local = local;
    status.tracking = tracking;
    if include_tags {
        match read_tags(project) {
            Ok(tags) => status.tags = tags,
            Err(error) => status.tags_error = Some(error),
        }
    }
    status.remotes = read(project, &["remote"])?
        .lines()
        .map(str::to_owned)
        .collect();
    if include_tags {
        if let Some(branch) = status.local.iter().find(|branch| {
            status.branch.as_ref() == Some(&branch.name) && status.remotes.contains(&branch.remote)
        }) {
            status.upstream_urls = Some(UpstreamUrls {
                fetch_id: remote_identity(project, &branch.remote).ok(),
                push_id: workbench::sync_url(project, branch, true)
                    .ok()
                    .map(|url| url_identity(&url)),
            });
        }
    }
    Ok(status)
}

#[derive(Clone, Deserialize, Serialize)]
pub struct RemoteRef {
    pub name: String,
    pub oid: String,
    pub available: bool,
}
#[derive(Clone, Deserialize, Serialize)]
pub struct Remote {
    pub name: String,
    pub timestamp: u64,
    pub refs: Vec<RemoteRef>,
    pub error: Option<String>,
    pub history_error: Option<String>,
}
pub fn remote_identity(project: &Project, name: &str) -> Result<String, String> {
    let url = read(project, &["remote", "get-url", "--", name])?;
    Ok(url_identity(&url))
}

fn url_identity(url: &str) -> String {
    use std::hash::{Hash, Hasher};
    let mut hash = std::collections::hash_map::DefaultHasher::new();
    url.hash(&mut hash);
    format!("{:016x}", hash.finish())
}

fn remote_refs(project: &Project, name: &str) -> Result<Vec<RemoteRef>, String> {
    let mut cmd = git_cmd(&project.path);
    cmd.args(["ls-remote", "--heads", "--", name]);
    let text = output(cmd, 15).map_err(|error| {
        let error = error.to_lowercase();
        if [
            "authentication failed",
            "permission denied",
            "could not read username",
            "terminal prompts disabled",
            "repository not found",
            "publickey",
        ]
        .iter()
        .any(|word| error.contains(word))
        {
            "云端认证失败或没有仓库访问权限。".to_owned()
        } else {
            "无法连接远端，请检查网络与 Git 设置。".to_owned()
        }
    })?;
    Ok(text
        .lines()
        .filter_map(|line| {
            let (oid, reference) = line.split_once('\t')?;
            let branch = reference.strip_prefix("refs/heads/")?;
            if !valid_oid(oid) {
                return None;
            }
            Some(RemoteRef {
                name: format!("{name}/{branch}"),
                oid: oid.into(),
                available: has_commit(project, oid),
            })
        })
        .collect())
}
pub fn valid_oid(s: &str) -> bool {
    matches!(s.len(), 40 | 64) && s.bytes().all(|b| b.is_ascii_hexdigit())
}
fn has_commit(p: &Project, oid: &str) -> bool {
    read(p, &["cat-file", "-e", &format!("{oid}^{{commit}}")]).is_ok()
}
pub fn verify_remote(p: &Project, name: &str) -> Result<Remote, String> {
    let refs = remote_refs(p, name)?;
    Ok(Remote {
        name: name.into(),
        timestamp: now(),
        refs,
        error: None,
        history_error: None,
    })
}
pub fn hydrate_remote(p: &Project, remote: &mut Remote) {
    for attempt in 0..2 {
        let mut missing = remote.refs.iter().filter(|r| !r.available).peekable();
        if missing.peek().is_none() {
            return;
        }
        let mut cmd = git_cmd(&p.path);
        cmd.args([
            "-c",
            "fetch.writeCommitGraph=false",
            "fetch",
            "--no-write-fetch-head",
            "--no-tags",
            "--no-prune",
            "--no-recurse-submodules",
            "--no-auto-gc",
            "--refmap=",
            "--",
            &remote.name,
        ]);
        for r in missing {
            if let Some(branch) = r.name.strip_prefix(&format!("{}/", remote.name)) {
                cmd.arg(format!("refs/heads/{branch}"));
            }
        }
        let fetched = output(cmd, 45).is_ok();
        for r in &mut remote.refs {
            r.available = has_commit(p, &r.oid);
        }
        if remote.refs.iter().all(|r| r.available) {
            return;
        }
        if fetched && attempt == 0 {
            if let Ok(refs) = remote_refs(p, &remote.name) {
                remote.refs = refs;
                remote.timestamp = now();
                continue;
            }
        }
        break;
    }
    remote.history_error = Some("部分云端历史暂不可用，刷新后可重试。".into());
}
pub fn now() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}

#[derive(Clone, Serialize)]
pub struct Commit {
    pub sha: String,
    pub date: String,
    pub subject: String,
    pub author: String,
    pub parents: String,
}
const COMMIT_FORMAT: &str = "--format=%H%x00%as%x00%s%x00%an%x00%P";

fn parse_commit(line: &str) -> Option<Commit> {
    let mut fields = line.split('\0');
    Some(Commit {
        sha: fields.next()?.into(),
        date: fields.next()?.into(),
        subject: fields.next()?.into(),
        author: fields.next()?.into(),
        parents: fields.next()?.into(),
    })
}

pub fn commit_summary(p: &Project, oid: &str) -> Result<Commit, String> {
    if !valid_oid(oid) || read(p, &["cat-file", "-t", oid])?.trim() != "commit" {
        return Err("无效提交 ID。".into());
    }
    read(p, &["show", "--no-patch", COMMIT_FORMAT, oid, "--"])?
        .lines()
        .next()
        .and_then(parse_commit)
        .ok_or_else(|| "无法读取提交摘要。".into())
}

pub fn history(p: &Project, tips: &[String]) -> Result<Vec<Commit>, String> {
    let mut seen = HashSet::new();
    let mut input = String::new();
    for tip in tips {
        if !valid_oid(tip) {
            return Err("无效提交 ID。".into());
        }
        if seen.insert(tip) {
            input.push_str(tip);
            input.push('\n');
        }
    }
    if seen.is_empty() {
        return Ok(Vec::new());
    }
    let mut cmd = git_cmd(&p.path);
    cmd.args(["log", "--date-order", COMMIT_FORMAT, "--stdin", "--"]);
    Ok(output_with_input(cmd, 45, &input)?
        .lines()
        .filter_map(parse_commit)
        .collect())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryPage {
    pub commits: Vec<Commit>,
    pub has_more: bool,
}

#[derive(Clone)]
pub struct HistoryCache {
    pub tips: Vec<String>,
    pub oids: Vec<String>,
    pub last_used: std::time::Instant,
}

fn history_input(tips: &[String]) -> Result<String, String> {
    let mut seen = HashSet::new();
    let mut input = String::new();
    for tip in tips {
        if !valid_oid(tip) {
            return Err("无效提交 ID。".into());
        }
        if seen.insert(tip) {
            input.push_str(tip);
            input.push('\n');
        }
    }
    Ok(input)
}

// 列出日期序的完整提交 SHA 快照；只传 SHA，供后续分页切片，不重复遍历提交图。
pub fn history_snapshot(p: &Project, tips: &[String]) -> Result<Vec<String>, String> {
    let input = history_input(tips)?;
    if input.is_empty() {
        return Ok(Vec::new());
    }
    let mut cmd = git_cmd(&p.path);
    cmd.args(["rev-list", "--date-order", "--stdin", "--"]);
    let output = output_with_input(cmd, 45, &input)?;
    Ok(output
        .lines()
        .map(str::trim)
        .filter(|line| valid_oid(line))
        .map(str::to_owned)
        .collect())
}

// 从已缓存的 SHA 快照读取一页；--no-walk=unsorted 保持快照顺序，避免再次遍历历史。
pub fn history_page_from_oids(
    p: &Project,
    oids: &[String],
    skip: usize,
    limit: usize,
) -> Result<HistoryPage, String> {
    let limit = limit.clamp(1, 500);
    if skip >= oids.len() {
        return Ok(HistoryPage {
            commits: Vec::new(),
            has_more: false,
        });
    }
    let end = (skip + limit).min(oids.len());
    let page_oids = &oids[skip..end];
    let has_more = end < oids.len();
    let input = page_oids.join("\n") + "\n";
    let mut cmd = git_cmd(&p.path);
    cmd.args([
        "log",
        "--no-walk=unsorted",
        COMMIT_FORMAT,
        "--stdin",
        "--",
    ]);
    let output = output_with_input(cmd, 45, &input)?;
    let commits: Vec<Commit> = output.lines().filter_map(parse_commit).collect();
    Ok(HistoryPage { commits, has_more })
}

#[cfg_attr(not(test), allow(dead_code))]
pub fn history_page(
    p: &Project,
    tips: &[String],
    skip: usize,
    limit: usize,
) -> Result<HistoryPage, String> {
    let mut seen = HashSet::new();
    let mut input = String::new();
    for tip in tips {
        if !valid_oid(tip) {
            return Err("无效提交 ID。".into());
        }
        if seen.insert(tip) {
            input.push_str(tip);
            input.push('\n');
        }
    }
    if seen.is_empty() {
        return Ok(HistoryPage {
            commits: Vec::new(),
            has_more: false,
        });
    }
    let limit = limit.clamp(1, 500);
    let mut cmd = git_cmd(&p.path);
    cmd.args([
        "log",
        "--date-order",
        COMMIT_FORMAT,
        &format!("--skip={skip}"),
        &format!("--max-count={}", limit + 1),
        "--stdin",
        "--",
    ]);
    let output = output_with_input(cmd, 45, &input)?;
    let mut commits: Vec<Commit> = output.lines().filter_map(parse_commit).collect();
    let has_more = commits.len() > limit;
    commits.truncate(limit);
    Ok(HistoryPage { commits, has_more })
}

pub fn divergence(p: &Project, local: &str, upstream: &str) -> Option<Vec<u32>> {
    if !valid_oid(local) || !valid_oid(upstream) {
        return None;
    }
    if local == upstream {
        return Some(vec![0, 0]);
    }
    if read(p, &["rev-parse", "--is-shallow-repository"])
        .ok()?
        .trim()
        == "true"
    {
        return None;
    }
    let result: Vec<u32> = read(
        p,
        &[
            "rev-list",
            "--left-right",
            "--count",
            &format!("{local}...{upstream}"),
        ],
    )
    .ok()?
    .split_whitespace()
    .map(str::parse)
    .collect::<Result<_, _>>()
    .ok()?;
    if result.len() == 2 {
        Some(result)
    } else {
        None
    }
}

pub fn commit_files(p: &Project, oid: &str) -> Result<Vec<BTreeMap<&'static str, String>>, String> {
    if !valid_oid(oid) {
        return Err("无效提交 ID。".into());
    }
    let raw = read(
        p,
        &[
            "show",
            "--format=",
            "--first-parent",
            "--diff-merges=first-parent",
            "--no-renames",
            "--no-ext-diff",
            "--numstat",
            "-z",
            oid,
            "--",
        ],
    )?;
    Ok(raw
        .split('\0')
        .filter_map(|line| {
            let f: Vec<_> = line.splitn(3, '\t').collect();
            if f.len() != 3 {
                return None;
            }
            Some(BTreeMap::from([
                ("plus", f[0].into()),
                ("minus", f[1].into()),
                ("path", f[2].into()),
            ]))
        })
        .collect())
}
pub fn patch(p: &Project, oid: Option<&str>, path: &str, group: &str) -> Result<String, String> {
    patch_text(p, oid, path, group, None).map(|(text, _)| text)
}

fn patch_text(
    p: &Project,
    oid: Option<&str>,
    path: &str,
    group: &str,
    old: Option<&str>,
) -> Result<(String, bool), String> {
    if let Some(oid) = oid {
        if !valid_oid(oid) {
            return Err("无效提交 ID。".into());
        }
        let mut args = vec![
            "show",
            "--format=",
            "--first-parent",
            "--diff-merges=first-parent",
            "--no-ext-diff",
            "--no-textconv",
            "--find-renames",
            oid,
            "--",
            path,
        ];
        if let Some(old) = old.filter(|old| *old != path) {
            args.push(old);
        }
        return git_patch(p, &args);
    }
    if group == "untracked" {
        let path = p.path.join(path);
        if fs::symlink_metadata(&path)
            .map_err(|e| e.to_string())?
            .is_symlink()
        {
            let link = format!(
                "链接 → {}",
                fs::read_link(path).map_err(|e| e.to_string())?.display()
            );
            return read_patch(&mut link.as_bytes()).map_err(|e| e.to_string());
        }
        let mut bytes = Vec::new();
        fs::File::open(path)
            .and_then(|f| f.take(131073).read_to_end(&mut bytes))
            .map_err(|e| e.to_string())?;
        let truncated = bytes.len() > 131072;
        bytes.truncate(131072);
        let text = match std::str::from_utf8(&bytes) {
            Ok(text) if !bytes.contains(&0) => text.to_owned(),
            Err(e) if truncated && e.error_len().is_none() => {
                String::from_utf8_lossy(&bytes[..e.valid_up_to()]).into_owned()
            }
            _ => "二进制文件".into(),
        };
        let (raw, clipped) = read_patch(&mut text.as_bytes()).map_err(|e| e.to_string())?;
        return Ok((raw, truncated || clipped));
    }
    let mut args = vec!["diff", "--no-ext-diff", "--no-textconv", "--find-renames"];
    if group == "staged" {
        args.push("--cached");
    }
    args.extend(["--", path]);
    if let Some(old) = old.filter(|old| *old != path) {
        args.push(old);
    }
    git_patch(p, &args)
}

pub(crate) fn git_patch(p: &Project, args: &[&str]) -> Result<(String, bool), String> {
    let mut cmd = git_cmd(&p.path);
    cmd.arg("--no-optional-locks").args(args);
    run_git(cmd, 15, Stdio::null(), read_patch)
}

// Bound each read before looking for a newline. A single minified line can
// be larger than the entire preview. UTF-8 needs at most four bytes per char.
fn read_patch(stream: &mut dyn Read) -> io::Result<(String, bool)> {
    const LINES: usize = 500;
    const COLUMNS: usize = 1200;
    const LINE_BYTES: usize = 4 * (COLUMNS + 1);
    let mut reader = BufReader::new(stream);
    let mut bytes = Vec::with_capacity(LINE_BYTES);
    let mut raw = String::new();
    let mut truncated = false;
    for index in 0..LINES {
        bytes.clear();
        let n = reader
            .by_ref()
            .take(LINE_BYTES as u64)
            .read_until(b'\n', &mut bytes)?;
        if n == 0 {
            break;
        }
        if bytes.last() == Some(&b'\n') {
            bytes.pop();
            if bytes.last() == Some(&b'\r') {
                bytes.pop();
            }
        } else if n == LINE_BYTES {
            reader.skip_until(b'\n')?;
        }
        if index > 0 {
            raw.push('\n');
        }
        let line = String::from_utf8_lossy(&bytes);
        let mut chars = line.chars();
        raw.extend(chars.by_ref().take(COLUMNS));
        truncated |= chars.next().is_some();
    }
    // Keep consuming the pipe so a large Git producer can exit normally.
    let remaining = io::copy(&mut reader, &mut io::sink())?;
    Ok((raw, truncated || remaining > 0))
}

mod commit;
pub use commit::commit;

mod workbench;
pub use workbench::*;

#[cfg(test)]
mod property_tests {
    use super::*;

    #[test]
    fn property_read_patch_bounds_lines_columns_and_utf8() {
        let mut seed: u64 = 0x1234_5678_9ABC_DEF0;
        let mut next = || {
            seed = seed.wrapping_mul(6364136223846793005).wrapping_add(1);
            seed
        };
        let alphabet = ['a', '中', '🌍', ' ', '+', '-', '\t'];
        for _ in 0..80 {
            let line_count = (next() % 520) as usize;
            let mut input = String::new();
            let mut expected_truncated = line_count > 500;
            for i in 0..line_count {
                if i > 0 {
                    input.push('\n');
                }
                let cols = if next() % 10 == 0 {
                    1201 + (next() % 600) as usize
                } else {
                    (next() % 80) as usize
                };
                if i < 500 && cols > 1200 {
                    expected_truncated = true;
                }
                for _ in 0..cols {
                    input.push(alphabet[(next() as usize) % alphabet.len()]);
                }
            }
            let (out, truncated) = read_patch(&mut input.as_bytes()).unwrap();
            let out_lines: Vec<&str> = if out.is_empty() && line_count == 0 {
                vec![]
            } else {
                out.split('\n').collect()
            };
            assert!(out_lines.len() <= 500, "lines={} > 500", out_lines.len());
            for (idx, line) in out_lines.iter().enumerate() {
                assert!(
                    line.chars().count() <= 1200,
                    "line {idx} len={} > 1200",
                    line.chars().count()
                );
            }
            assert_eq!(truncated, expected_truncated);
            if line_count > 1 && line_count <= 500 {
                assert_eq!(out_lines.len(), line_count);
            }
        }
    }

    #[test]
    fn property_parse_branch_groups_partitions_heads_and_remotes() {
        let raw = [
            "refs/heads/main\0aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\0origin\0refs/heads/main\0origin/main\0",
            "refs/remotes/origin/main\0aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\0\0\0\0",
            "refs/remotes/origin/HEAD\0aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\0\0\0\0refs/remotes/origin/main",
            "refs/tags/v1\0aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\0\0\0\0",
        ]
        .join("\n");
        let (local, tracking) = parse_branch_groups(&raw);
        assert_eq!(local.len(), 1);
        assert_eq!(local[0].name, "main");
        assert_eq!(tracking.len(), 1);
        assert_eq!(tracking[0].name, "origin/main");
    }
}
