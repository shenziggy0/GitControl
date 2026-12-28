use super::*;

fn args(values: &[&str]) -> Vec<String> {
    values.iter().map(|s| (*s).to_owned()).collect()
}

fn check_ref(p: &Project, name: &str, space: &str) -> Result<()> {
    if name.is_empty()
        || name.starts_with('-')
        || matches!(name, "HEAD" | "@")
        || name.starts_with("refs/")
        || name.contains('\u{fffd}')
        || run(p, &["check-ref-format", &format!("refs/{space}/{name}")]).is_err()
    {
        return Err("名称无效，请检查空格、路径和特殊字符。".into());
    }
    Ok(())
}

fn check_commit(p: &Project, oid: &str) -> Result<()> {
    if !git::valid_oid(oid) || run(p, &["cat-file", "-t", oid]).as_deref() != Ok("commit") {
        return Err("请输入本仓库内提交的完整 SHA。".into());
    }
    Ok(())
}

fn unused(p: &Project, info: &Inventory, name: &str, space: &str) -> Result<()> {
    check_ref(p, name, space)?;
    if (space == "heads" && info.repo.local.iter().any(|b| b.name == name))
        || (space == "tags" && info.repo.tags.iter().any(|t| t.name == name))
    {
        return Err("名称已存在，请使用新名称。".into());
    }
    Ok(())
}

// Git status can omit these tracked files, even when their contents differ
// from the index. A stash or checkout may then discard the unrecorded edit.
fn check_index(p: &Project) -> Result<()> {
    let entries = run(p, &["ls-files", "-v", "-z"])?;
    if let Some(entry) = entries.split_terminator('\0').find(|entry| {
        entry
            .as_bytes()
            .first()
            .is_some_and(|c| *c == b'S' || c.is_ascii_lowercase())
    }) {
        let file = entry.get(2..).unwrap_or_default();
        return Err(format!("文件 {file} 设置了 assume-unchanged 或 skip-worktree，Git 可能漏掉本地改动。已停止操作，请先备份并核对索引设置。"));
    }
    Ok(())
}

pub(super) fn tree_to_remove<'a>(p: &Project, trees: &'a [Tree], target: &str) -> Result<&'a Tree> {
    let tree = trees
        .iter()
        .find(|t| t.path == target && t.removable)
        .ok_or("只能移除同级、未锁定的其他关联工作树。")?;
    let other = Project {
        path: target.into(),
        ..p.clone()
    };
    root(&other)?;
    if !fs::symlink_metadata(other.path.join(".git")).is_ok_and(|m| m.is_file())
        || common(&other)? != common(p)?
    {
        return Err("目标不属于这个仓库。".into());
    }
    check_index(&other)?;
    let status = git::status(&other)?;
    if !blocked(&other, &status)?.is_empty()
        || status.head.as_ref() != Some(&tree.oid)
        || !run(
            &other,
            &[
                "status",
                "--porcelain",
                "-z",
                "--ignored",
                "--untracked-files=all",
                "--ignore-submodules=none",
            ],
        )?
        .is_empty()
    {
        return Err(
            "该工作树存在改动、未跟踪或被忽略的文件，或操作尚未结束。请先核对并备份。".into(),
        );
    }
    Ok(tree)
}

// Merge strategies can overwrite ignored files even with --no-overwrite-ignore.
// Include transient paths that can disappear again before the final checkout.
pub(super) fn protect_checkout(p: &Project, kind: Kind, plan: &Plan, planning: bool) -> Result<()> {
    let Some(oid) = plan.checkout.as_deref() else {
        return Ok(());
    };
    check_index(p)?;
    // A pull may refer to an object not on this machine yet. Only the
    // incoming tree check can wait for the fetch, never the index check.
    if planning && matches!(kind, Kind::Pull) && check_commit(p, oid).is_err() {
        return Ok(());
    }
    let ignored = run(
        p,
        &[
            "-c",
            "core.precomposeunicode=true",
            "-c",
            "core.fsmonitor=false",
            "ls-files",
            "--others",
            "--ignored",
            "--exclude-standard",
            "--directory",
            "-z",
        ],
    )?;
    if ignored.is_empty() {
        return Ok(());
    }
    let mut files = HashSet::new();
    let mut dirs = HashSet::new();
    for path in ignored.split_terminator('\0') {
        let path = path.trim_end_matches('/').to_lowercase();
        for (i, _) in path.match_indices('/') {
            dirs.insert(path[..i].to_owned());
        }
        files.insert(path);
    }
    let check = |paths: String| -> Result<()> {
        for path in paths.split_terminator('\0') {
            let path = path.to_lowercase();
            if files.contains(&path)
                || dirs.contains(&path)
                || path
                    .match_indices('/')
                    .any(|(i, _)| files.contains(&path[..i]))
            {
                return Err(format!(
                    "操作可能覆盖被忽略的本地文件，请先备份并移走对应文件（{path}）。"
                ));
            }
        }
        Ok(())
    };
    let check_tree = |tree: &str| {
        check(run(
            p,
            &[
                "-c",
                "core.precomposeunicode=true",
                "ls-tree",
                "-r",
                "-z",
                "--name-only",
                tree,
            ],
        )?)
    };
    check_tree(oid)?;
    if matches!(kind, Kind::Rebase) {
        let from = &plan.backup.as_ref().ok_or(STALE)?.oid;
        check(run(
            p,
            &[
                "-c",
                "core.precomposeunicode=true",
                "log",
                "--format=",
                "--no-show-signature",
                "--name-only",
                "-z",
                "--no-renames",
                "-m",
                "--first-parent",
                "--root",
                &format!("{oid}..{from}"),
                "--",
            ],
        )?)?;
    }
    if matches!(kind, Kind::ApplyStash | Kind::RecoverStash) {
        // Stash parents after the base contain the index and optional untracked files.
        let parents = run(
            p,
            &[
                "show",
                "--no-patch",
                "--no-show-signature",
                "--format=%P",
                oid,
                "--",
            ],
        )?;
        for parent in parents.split_whitespace().skip(1) {
            if !git::valid_oid(parent) {
                return Err(STALE.into());
            }
            check_tree(parent)?;
        }
    }
    Ok(())
}

fn remote_plan(
    p: &Project,
    repo: &git::Status,
    target: &str,
    pull: bool,
    plan: &mut Plan,
) -> Result<()> {
    let current = repo
        .local
        .iter()
        .find(|b| Some(&b.name) == repo.branch.as_ref());
    let (remote, reference) = if pull {
        let branch = current
            .filter(|b| b.merge.starts_with("refs/heads/"))
            .ok_or("当前分支未关联远端上游。")?;
        (&*branch.remote, &*branch.merge)
    } else {
        (target, "refs/heads/*")
    };
    if !repo.remotes.iter().any(|r| r == remote) {
        return Err("请选择仓库已配置的远端。".into());
    }
    check_ref(p, remote, "remotes")?;
    let url =
        run(p, &["remote", "get-url", "--all", "--", remote]).map_err(|_| "远端地址不可用。")?;
    if url.is_empty() || url.contains('\n') || url.starts_with('-') {
        return Err("请检查远端地址或多个地址的配置。".into());
    }
    let heads = run(p, &["ls-remote", "--heads", "--", remote, reference])
        .map_err(|_| "无法核对远端，请检查网络、认证和仓库配置。")?;
    plan.remote_digest = Sha256::digest(format!("{url}\0{heads}")).to_vec();
    let suffix = reference.strip_prefix("refs/heads/").ok_or(STALE)?;
    let dest = format!("refs/remotes/{remote}/{suffix}");
    // Explicit refspec and empty refmap exclude mirrors and custom tracking destinations.
    plan.fetch = Some(args(&[
        "fetch",
        "--no-tags",
        "--no-prune",
        "--no-recurse-submodules",
        "--refmap=",
        "--atomic",
        "--",
        remote,
        &format!("{reference}:{dest}"),
    ]));
    if pull {
        check_ref(p, suffix, "heads")?;
        let oid = heads
            .lines()
            .filter_map(|s| s.split_once('\t'))
            .find(|(oid, name)| *name == reference && git::valid_oid(oid))
            .map(|v| v.0)
            .ok_or("远端上游分支不存在。")?;
        let branch = current.ok_or(STALE)?;
        let effect = if let Some(counts) = git::divergence(p, &branch.oid, oid) {
            if counts[0] > 0 && counts[1] > 0 {
                return Err("双方已有不同的提交，无法快进。请先获取，再选择合并或变基。".into());
            }
            if counts[1] == 0 {
                return Err("当前分支已包含上游提交，无需拉取。".into());
            }
            format!("将快进 {} 次提交。", counts[1])
        } else {
            "获取后检查历史，无法快进时保留本地分支原位。".into()
        };
        plan.checkout = Some(oid.to_owned());
        plan.title = "仅快进拉取".into();
        plan.detail = format!(
            "获取 {remote}/{suffix}（{}）并更新 {} 的工作区。{effect}",
            &oid[..10],
            branch.name
        );
        plan.args = args(&[
            "merge",
            "--ff-only",
            "--no-overwrite-ignore",
            "--no-edit",
            oid,
        ]);
    } else {
        plan.title = format!("获取 {remote}");
        plan.detail = format!("远端有 {} 个分支。更新 {remote}/ 下的跟踪分支，不清理过期分支，不改变本地分支、标签或工作区。", heads.lines().count());
    }
    Ok(())
}

pub(super) fn build(p: &Project, request: &Operation) -> Result<Plan> {
    use Kind::*;
    let Operation { kind, target, name } = request;
    if [target, name]
        .iter()
        .any(|s| s.len() > 4096 || s.contains(char::is_control))
        || name.len() > 240
    {
        return Err("输入过长或包含控制字符。".into());
    }
    let info = inventory(p, false)?;
    if !info.blocked.is_empty() {
        return Err(info.blocked);
    }
    let repo = &info.repo;
    let head = repo.head.as_deref().unwrap_or_default();
    let branch = repo.branch.as_deref().unwrap_or("分离 HEAD");
    let current = format!("{branch}（{}）", head.get(..10).unwrap_or("无提交"));
    let mut plan = Plan {
        local_digest: local_digest(repo)?,
        state: Sha256::digest(
            serde_json::to_vec(&(&p.id, common(p)?, &info)).map_err(|e| e.to_string())?,
        )
        .to_vec(),
        ..Plan::default()
    };
    if !matches!(kind, Fetch | Recover | RecoverTag | RemoveTree) && !git::valid_oid(head) {
        return Err("请先创建首次提交。".into());
    }
    if matches!(kind, Merge | Rebase | Undo | Pick | Pull) && repo.branch.is_none() {
        return Err("请先切换到本地分支。".into());
    }
    if matches!(
        kind,
        Switch | Merge | Rebase | ApplyStash | RecoverStash | Pick | Pull
    ) && !repo.files.is_empty()
    {
        return Err("请先提交或用 stash 保存工作区和暂存区的改动。".into());
    }
    let save = |kind, oid: &str, label: &str| {
        Some(Backup {
            kind,
            oid: oid.into(),
            label: label.into(),
        })
    };
    if matches!(
        kind,
        Switch | Merge | Rebase | Undo | Pick | Pull | ApplyStash | RecoverStash
    ) {
        plan.backup = save("head", head, "当前提交");
    }
    match kind {
        Create | Recover => {
            unused(p, &info, name, "heads")?;
            let oid = if matches!(kind, Recover) || !target.is_empty() {
                target.as_str()
            } else {
                head
            };
            check_commit(p, oid)?;
            plan.title = format!("新建分支 {name}");
            plan.detail = format!("从 {} 创建本地分支。工作区保持在 {current}。", &oid[..10]);
            plan.args = args(&["branch", "--no-track", "--", name, oid]);
        }
        Switch | Rename | Delete | AddTree => {
            let local = repo
                .local
                .iter()
                .find(|b| b.name == *target)
                .ok_or("请选择已有本地分支。")?;
            check_ref(p, target, "heads")?;
            let oid = &local.oid;
            check_commit(p, oid)?;
            if info.trees.iter().any(|t| {
                t.branch == *target && !(matches!(kind, Rename) && Path::new(&t.path) == p.path)
            }) {
                return Err("该分支已在工作树中使用，请先切换到其他分支。".into());
            }
            match kind {
                Switch => {
                    plan.checkout = Some(oid.clone());
                    plan.title = format!("切换到 {target}");
                    plan.detail =
                        format!("从 {current} 切换到 {}，更新暂存区和工作区。", &oid[..10]);
                    plan.args = args(&[
                        "switch",
                        "--no-guess",
                        "--no-overwrite-ignore",
                        "--",
                        target,
                    ]);
                }
                Rename => {
                    unused(p, &info, name, "heads")?;
                    plan.title = format!("重命名 {target}");
                    plan.detail = format!("本地分支改为 {name}，保留上游设置，远端分支名称不变。");
                    plan.backup = save("branch", oid, "原分支提交");
                    plan.args = args(&["branch", "-m", "--", target, name]);
                }
                Delete => {
                    run(p, &["merge-base", "--is-ancestor", oid, head])
                        .map_err(|_| "当前提交未完整包含目标分支，已阻止删除。")?;
                    plan.title = format!("删除本地分支 {target}");
                    plan.detail =
                        format!("删除已合入 {current} 的分支及其本地配置，远端分支不变。");
                    plan.backup = save("branch", oid, "分支提交");
                    plan.args = args(&["branch", "-d", "--", target]);
                }
                AddTree => {
                    if name.is_empty()
                        || name.starts_with(['.', '-'])
                        || name.contains(['/', '\\'])
                        || name.trim() != name
                    {
                        return Err("请输入同级目录名称，不能带路径、前导点或短横线。".into());
                    }
                    let path = p.path.parent().ok_or("无可用上级目录。")?.join(name);
                    if !matches!(fs::symlink_metadata(&path), Err(e) if e.kind() == std::io::ErrorKind::NotFound)
                        || info.trees.iter().any(|t| Path::new(&t.path) == path)
                    {
                        return Err("该路径已存在、已登记或无法访问。".into());
                    }
                    let path = path.to_str().ok_or("目录路径无法显示。")?;
                    plan.title = "添加关联工作树".into();
                    plan.detail = format!(
                        "在 {path} 检出 {target}（{}）。与本仓库共享提交和分支，各自保留工作区。",
                        &oid[..10]
                    );
                    plan.args = args(&["worktree", "add", "--no-guess-remote", "--", path, target]);
                }
                _ => unreachable!(),
            }
        }
        RemoveTree => {
            let tree = tree_to_remove(p, &info.trees, target)?;
            plan.title = "移除关联工作树".into();
            plan.detail = format!(
                "删除目录 {target} 及其中的检出文件，保留分支和提交。此操作不会进入废纸篓。"
            );
            plan.backup = save("tree", &tree.oid, "工作树提交");
            plan.args = args(&["worktree", "remove", "--", target]);
        }
        Fetch | Pull => remote_plan(p, repo, target, matches!(kind, Pull), &mut plan)?,
        Merge | Rebase => {
            let source = repo
                .local
                .iter()
                .map(|b| ("heads", b))
                .chain(repo.tracking.iter().map(|b| ("remotes", b)))
                .find(|(ns, b)| format!("refs/{ns}/{}", b.name) == *target)
                .map(|(_, b)| b)
                .ok_or("请选择要合入的本地或远端跟踪分支。")?;
            let oid = &source.oid;
            check_commit(p, oid)?;
            let counts = git::divergence(p, head, oid).ok_or("历史不完整，无法核对变更范围。")?;
            if counts[1] == 0 {
                return Err("当前分支已包含目标提交。".into());
            }
            plan.checkout = Some(oid.clone());
            let incoming = format!("{}（{}）", source.name, &oid[..10]);
            if matches!(kind, Merge) {
                plan.title = format!("合并到 {branch}");
                plan.detail = format!(
                    "从 {incoming} 合入 {} 次提交。不能快进时创建合并提交，冲突时停止。",
                    counts[1]
                );
                plan.args = args(&[
                    "merge",
                    "--ff",
                    "--no-edit",
                    "--no-overwrite-ignore",
                    "-m",
                    &format!("合并 {} 到 {branch}", source.name),
                    oid,
                ]);
            } else {
                plan.title = format!("变基 {branch}");
                plan.detail = format!("以 {incoming} 为基底，重放本地最多 {} 次提交，提交号可能改变，默认不保留合并结构。已共享的分支请谨慎操作。", counts[0]);
                plan.args = args(&[
                    "rebase",
                    "--no-autostash",
                    "--no-rebase-merges",
                    "--no-fork-point",
                    oid,
                ]);
            }
        }
        SaveStash => {
            plan.checkout = Some(head.to_owned());
            plan.title = "保存到 stash".into();
            plan.detail = format!("在 {current} 保存 {} 组改动后清理工作区和暂存区，包含未跟踪文件，不含忽略文件和子模块内部改动。", repo.files.len());
            let paths = repo
                .files
                .iter()
                .take(6)
                .map(|f| f.path.as_str())
                .collect::<Vec<_>>();
            plan.detail.push_str(&paths.join("、"));
            if repo.files.len() > 6 {
                plan.detail.push('…');
            }
            // Git internally cleans a generated pathspec after recording untracked
            // files. No user pathspec is passed to this command.
            plan.args = args(&[
                "--no-literal-pathspecs",
                "stash",
                "push",
                "--include-untracked",
            ]);
            if !name.is_empty() {
                plan.args.extend(args(&["-m", name]));
            }
        }
        ApplyStash | DropStash | RecoverStash => {
            let recovered = matches!(kind, RecoverStash);
            let list = if recovered {
                &info.points
            } else {
                &info.stashes
            };
            let entry = list
                .iter()
                .find(|s| s.key == *target && (!recovered || s.key.ends_with("/stash")))
                .ok_or("stash 已改变，请刷新列表。")?;
            if matches!(kind, DropStash) {
                plan.title = format!("删除 {}", entry.key);
                plan.detail = format!(
                    "从 stash 列表移除「{}」，后续记录会重新编号，工作区不变。",
                    entry.label
                );
                plan.backup = save("stash", &entry.oid, "stash 内容");
                plan.args = args(&["stash", "drop", target]);
            } else {
                plan.checkout = Some(entry.oid.clone());
                plan.title = "应用 stash".into();
                plan.detail = format!("将「{}」{} 的内容和暂存状态恢复到 {current}，保留原记录。遇到冲突时请手动解决。", entry.label, &entry.oid[..10]);
                plan.args = args(&["stash", "apply", "--index", &entry.oid]);
            }
        }
        Undo => {
            let parent = run(p, &["rev-parse", "--verify", &format!("{head}^1")])
                .map_err(|_| "首次提交没有父提交，无法软撤销。")?;
            plan.title = "软撤销上次提交".into();
            plan.detail = format!("将 {current} 移到第一父提交 {}。文件和暂存区内容保持不变，上次提交的改动会与现有暂存内容合在一起。远端不变。", &parent[..10]);
            plan.args = args(&["reset", "--soft", &parent]);
        }
        Pick => {
            check_commit(p, target)?;
            let commit = git::commit_summary(p, target)?;
            plan.checkout = Some(target.clone());
            if commit.parents.split_whitespace().count() > 1 {
                return Err("拣选合并提交需要指定父提交，请在项目终端操作。".into());
            }
            plan.title = format!("拣选 {}", &target[..10]);
            plan.detail = format!(
                "将「{}」的改动应用到 {current} 并创建新提交，冲突时停止。",
                commit.subject
            );
            plan.args = args(&["cherry-pick", target]);
        }
        Tag | RecoverTag | DeleteTag => {
            if repo.tags_error.is_some() {
                return Err("标签列表不可用，请检查仓库。".into());
            }
            if matches!(kind, DeleteTag) {
                check_ref(p, target, "tags")?;
                if !repo.tags.iter().any(|t| t.name == *target) {
                    return Err("标签不存在。".into());
                }
                let reference = format!("refs/tags/{target}");
                let oid = run(p, &["show-ref", "--verify", "--hash", &reference])?;
                if !git::valid_oid(&oid) {
                    return Err(STALE.into());
                }
                plan.title = format!("删除标签 {target}");
                plan.detail = "只删除本地标签，包括本地附注，不会删除远端标签。".into();
                plan.backup = save("tag", &oid, "原标签对象");
                plan.args = args(&["update-ref", "--no-deref", "-d", &reference, &oid]);
            } else {
                unused(p, &info, name, "tags")?;
                let oid = if matches!(kind, RecoverTag) {
                    info.points
                        .iter()
                        .find(|e| e.key == *target && e.key.ends_with("/tag"))
                        .map(|e| e.oid.as_str())
                        .ok_or("找不到标签恢复点。")?
                } else {
                    let oid = if target.is_empty() { head } else { target };
                    check_commit(p, oid)?;
                    oid
                };
                plan.title = format!("新建本地标签 {name}");
                plan.detail = format!("标签指向对象 {}，不推送到远端。", &oid[..10]);
                plan.args = args(&[
                    "update-ref",
                    "--no-deref",
                    &format!("refs/tags/{name}"),
                    oid,
                    "",
                ]);
            }
        }
    }
    protect_checkout(p, *kind, &plan, true)?;
    if matches!(kind, SaveStash) && repo.files.is_empty() {
        return Err("工作区和暂存区没有可保存的改动。".into());
    }
    Ok(plan)
}
