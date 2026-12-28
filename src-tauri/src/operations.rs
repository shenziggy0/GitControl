//! Git writes are planned twice. The UI submits only an opaque, single-use ticket
//! at confirmation, never Git arguments, a path to remove, or an expected state.
use super::*;
use sha2::{Digest, Sha256};
use std::{fs, sync::LazyLock, time::Instant};

mod plan;
#[cfg(test)]
mod tests;

#[derive(Clone, Copy, Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
enum Kind {
    Create,
    Switch,
    Rename,
    Delete,
    Fetch,
    Pull,
    Merge,
    Rebase,
    SaveStash,
    ApplyStash,
    DropStash,
    Undo,
    Pick,
    Tag,
    DeleteTag,
    AddTree,
    RemoveTree,
    Recover,
    RecoverTag,
    RecoverStash,
}

#[derive(Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Operation {
    kind: Kind,
    target: String,
    name: String,
}

#[derive(Clone, Serialize)]
struct Entry {
    key: String,
    oid: String,
    label: String,
}

#[derive(Default, Clone, Serialize)]
struct Tree {
    path: String,
    oid: String,
    branch: String,
    removable: bool,
}

#[derive(Serialize)]
pub struct Inventory {
    repo: git::Status,
    trees: Vec<Tree>,
    stashes: Vec<Entry>,
    points: Vec<Entry>,
    log: Vec<Entry>,
    blocked: String,
}

const RESTORE: &str = "refs/gitcontrol/restore/";
const STALE: &str = "仓库、目标或预览已改变，请重新预览。";

fn run(p: &Project, args: &[&str]) -> Result<String> {
    git::read_at(&p.path, args)
}

fn root(p: &Project) -> Result<()> {
    if workspace::workflow_path(&p.path, Some(workspace::ProjectKind::Git))? != p.path {
        return Err("工作树位置已改变，请重新添加项目。".into());
    }
    Ok(())
}

fn common(p: &Project) -> Result<PathBuf> {
    let path = PathBuf::from(run(p, &["rev-parse", "--git-common-dir"])?);
    p.path.join(path).canonicalize().map_err(|e| e.to_string())
}

fn trees(p: &Project) -> Result<Vec<Tree>> {
    let raw = run(p, &["worktree", "list", "--porcelain", "-z"])?;
    let mut result = vec![];
    for (i, row) in raw.split("\0\0").filter(|s| !s.is_empty()).enumerate() {
        let mut tree = Tree::default();
        let mut locked = false;
        for part in row.split('\0') {
            if let Some(path) = part.strip_prefix("worktree ") {
                tree.path = path.into();
            } else if let Some(oid) = part.strip_prefix("HEAD ") {
                tree.oid = oid.into();
            } else if let Some(branch) = part.strip_prefix("branch refs/heads/") {
                tree.branch = branch.into();
            } else if part.starts_with("locked") || part.starts_with("prunable") || part == "bare" {
                locked = true;
            }
        }
        let path = Path::new(&tree.path);
        tree.removable = i != 0
            && !locked
            && path != p.path
            && path.parent() == p.path.parent()
            && git::valid_oid(&tree.oid)
            && path.canonicalize().is_ok_and(|v| v == path);
        result.push(tree);
    }
    Ok(result)
}

fn entries(raw: &str) -> Vec<Entry> {
    raw.lines()
        .filter_map(|line| {
            let mut cols = line.splitn(3, '\0');
            let key = cols.next()?;
            let oid = cols.next()?;
            let label = cols.next()?;
            git::valid_oid(oid).then(|| Entry {
                key: key.into(),
                oid: oid.into(),
                label: label.chars().take(180).collect(),
            })
        })
        .collect()
}

fn blocked(p: &Project, repo: &git::Status) -> Result<String> {
    let dir = PathBuf::from(run(p, &["rev-parse", "--absolute-git-dir"])?);
    let abort = [
        ("rebase-merge", "git rebase --abort"),
        ("rebase-apply/rebasing", "git rebase --abort"),
        ("rebase-apply", "git am --abort"),
        ("MERGE_HEAD", "git merge --abort"),
        ("CHERRY_PICK_HEAD", "git cherry-pick --abort"),
        ("REVERT_HEAD", "git revert --abort"),
    ]
    .into_iter()
    .find(|(marker, _)| dir.join(marker).exists());
    if let Some((_, command)) = abort {
        return Ok(format!("Git 操作未结束。请在项目终端用 git status 核对冲突，解决后继续，或用 {command} 退出。退出前请备份需要保留的手动修改。"));
    }
    if repo.operation_in_progress || repo.files.iter().any(|f| f.group == "conflict") {
        return Ok("存在未解决的冲突或进行中的操作，请在项目终端用 git status 查看。应用 stash 发生冲突时，原记录仍保留。".into());
    }
    Ok(String::new())
}

fn inventory(p: &Project, history: bool) -> Result<Inventory> {
    root(p)?;
    let repo = git::status(p)?;
    let blocked = blocked(p, &repo)?;
    let trees = trees(p)?;
    let stashes = entries(&run(p, &["stash", "list", "--format=%gd%x00%H%x00%gs"])?);
    let points = entries(&run(
        p,
        &[
            "for-each-ref",
            "--sort=-refname",
            "--format=%(refname)%00%(objectname)%00%(subject)",
            RESTORE,
        ],
    )?);
    let log = if history {
        entries(&run(
            p,
            &[
                "reflog",
                "show",
                "--all",
                "-n",
                "200",
                "--date=iso-strict",
                "--format=%gD%x00%H%x00%gs",
            ],
        )?)
    } else {
        vec![]
    };
    Ok(Inventory {
        repo,
        trees,
        stashes,
        points,
        log,
        blocked,
    })
}

#[derive(PartialEq, Debug)]
struct Backup {
    kind: &'static str,
    oid: String,
    label: String,
}

#[derive(Default, PartialEq, Debug)]
struct Plan {
    title: String,
    detail: String,
    backup: Option<Backup>,
    args: Vec<String>,
    fetch: Option<Vec<String>>,
    remote_digest: Vec<u8>,
    state: Vec<u8>,
    local_digest: Vec<u8>,
    checkout: Option<String>,
}

#[derive(Serialize)]
pub struct Preview {
    token: String,
    title: String,
    detail: String,
    recovery: String,
}

struct Ticket {
    token: String,
    created: Instant,
    request: Operation,
    plan: Plan,
}

static TICKETS: LazyLock<Mutex<HashMap<PathBuf, Ticket>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

fn preview(p: &Project, request: Operation) -> Result<Preview> {
    let plan = plan::build(p, &request)?;
    let result = Preview {
        token: uuid::Uuid::new_v4().to_string(),
        title: plan.title.clone(),
        detail: plan.detail.clone(),
        recovery: plan
            .backup
            .as_ref()
            .map(|b| {
                format!(
                    "执行前保存{} {}，可在「恢复」里找回。",
                    b.label,
                    &b.oid[..10]
                )
            })
            .unwrap_or_default(),
    };
    let mut tickets = TICKETS.lock().unwrap();
    tickets.retain(|_, t| t.created.elapsed() < Duration::from_secs(300));
    tickets.insert(
        p.path.clone(),
        Ticket {
            token: result.token.clone(),
            created: Instant::now(),
            request,
            plan,
        },
    );
    Ok(result)
}

fn take_ticket(p: &Project, token: &str) -> Result<Ticket> {
    let mut tickets = TICKETS.lock().unwrap();
    if tickets.get(&p.path).is_none_or(|t| t.token != token) {
        return Err(STALE.into());
    }
    let ticket = tickets.remove(&p.path).ok_or(STALE)?;
    if ticket.created.elapsed() >= Duration::from_secs(300) {
        return Err("预览已超过 5 分钟，请重新核对。".into());
    }
    Ok(ticket)
}

fn local_digest(repo: &git::Status) -> Result<Vec<u8>> {
    let bytes = serde_json::to_vec(&(
        &repo.head,
        &repo.branch,
        &repo.local,
        &repo.files,
        repo.operation_in_progress,
    ))
    .map_err(|e| e.to_string())?;
    Ok(Sha256::digest(bytes).to_vec())
}

fn write(p: &Project, args: &[String]) -> Result<String> {
    let mut cmd = git::git_cmd(&p.path);
    cmd.args([
        "-c",
        "core.editor=true",
        "-c",
        "core.fsmonitor=false",
        "-c",
        "rebase.updateRefs=false",
        "-c",
        "submodule.recurse=false",
        "-c",
        "merge.autoStash=false",
    ])
    .args(args);
    git::output(cmd, 120)
}

fn execute(p: &Project, ticket: Ticket) -> Result<String> {
    let plan = plan::build(p, &ticket.request)?;
    if ticket.plan != plan {
        return Err(STALE.into());
    }
    if let Some(backup) = &plan.backup {
        let reference = format!(
            "{RESTORE}{}-{}/{}",
            git::now(),
            uuid::Uuid::new_v4(),
            backup.kind
        );
        run(
            p,
            &["update-ref", "--no-deref", &reference, &backup.oid, ""],
        )
        .map_err(|_| "无法保存本地恢复点，已停止操作。")?;
    }
    if let Some(args) = &plan.fetch {
        write(p, args).map_err(|_| "获取失败，请检查网络、认证和远端配置，刷新后核对跟踪分支。")?;
        if matches!(ticket.request.kind, Kind::Pull)
            && run(p, &["rev-parse", "--verify", "FETCH_HEAD^{commit}"])?
                != *plan.args.last().ok_or(STALE)?
        {
            return Err("获取到的远端版本与预览不符，未合并，请重新预览。".into());
        }
    }
    if !plan.args.is_empty() {
        // Network I/O and reference hooks can take long enough for an external
        // checkout to change HEAD or for a user to edit a file.
        if local_digest(&git::status(p)?)? != plan.local_digest {
            return Err(STALE.into());
        }
        if matches!(ticket.request.kind, Kind::RemoveTree) {
            let trees = trees(p)?;
            let other = plan::tree_to_remove(p, &trees, &ticket.request.target)?;
            if other.oid != plan.backup.as_ref().ok_or(STALE)?.oid {
                return Err(STALE.into());
            }
        }
        if matches!(ticket.request.kind, Kind::DropStash)
            && run(p, &["rev-parse", "--verify", &ticket.request.target])?
                != plan.backup.as_ref().ok_or(STALE)?.oid
        {
            return Err(STALE.into());
        }
        // Ignored files are intentionally absent from git status and its digest.
        // They may appear while fetching or while a reference hook runs.
        plan::protect_checkout(p, ticket.request.kind, &plan, false)?;
        if let Err(error) = write(p, &plan.args) {
            let hint = git::status(p)
                .and_then(|s| blocked(p, &s))
                .unwrap_or_default();
            return Err(format!(
                "{}未完成。{}\n{}",
                plan.title,
                hint,
                error.chars().take(900).collect::<String>()
            ));
        }
    }
    if matches!(ticket.request.kind, Kind::SaveStash) && !git::status(p)?.files.is_empty() {
        return Err("工作区仍有未保存的改动，请核对 stash 列表和子模块状态。".into());
    }
    Ok(format!("已完成 · {}", plan.title))
}

fn protect_projects(settings: &Settings, request: &Operation) -> Result<()> {
    if matches!(request.kind, Kind::RemoveTree)
        && settings
            .projects
            .iter()
            .any(|p| p.path.starts_with(&request.target))
    {
        return Err(
            "该工作树或其中的项目已添加到 GitControl。请先从项目列表移除，再删除工作树。".into(),
        );
    }
    Ok(())
}

#[tauri::command]
pub async fn repo_operations(app: AppHandle, project_id: String) -> Result<Inventory> {
    background(move || inventory(&app.state::<App>().project(&project_id)?, true)).await
}

#[tauri::command]
pub async fn operation_preview(
    app: AppHandle,
    project_id: String,
    request: Operation,
) -> Result<Preview> {
    background(move || {
        let state = app.state::<App>();
        protect_projects(&state.settings.lock().unwrap(), &request)?;
        preview(&state.project(&project_id)?, request)
    })
    .await
}

#[tauri::command]
pub async fn operation_apply(app: AppHandle, project_id: String, token: String) -> Result<String> {
    background(move || {
        let state = app.state::<App>();
        let p = state.project(&project_id)?;
        let _write = workbench::lock_write(&state, &p)?;
        root(&p)?;
        // Different linked worktrees share refs and the stash stack.
        let shared = Project {
            path: common(&p)?,
            ..p.clone()
        };
        let _refs = workbench::lock_write(&state, &shared)?;
        let ticket = take_ticket(&p, &token)?;
        let _registered = if matches!(ticket.request.kind, Kind::RemoveTree) {
            let target = Project {
                path: PathBuf::from(&ticket.request.target),
                ..p.clone()
            };
            let lock = workbench::lock_write(&state, &target)?;
            let settings = state.settings.lock().unwrap();
            protect_projects(&settings, &ticket.request)?;
            Some((lock, settings))
        } else {
            None
        };
        execute(&p, ticket)
    })
    .await
}
