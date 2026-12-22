use super::*;
use git::{read_at, valid_oid};

fn require_commit(p: &Project, oid: &str) -> Result<()> {
    if !valid_oid(oid) || read_at(&p.path, &["cat-file", "-t", oid])? != "commit" {
        return Err("请指定有效的完整提交号。".into());
    }
    Ok(())
}

fn compare(p: &Project, base: &str, tip: &str, file: Option<&str>) -> Result<Value> {
    require_commit(p, base)?;
    require_commit(p, tip)?;
    if let Some(file) = file {
        let (raw, truncated) = git::git_patch(
            p,
            &[
                "diff",
                "--no-ext-diff",
                "--no-textconv",
                "--no-renames",
                base,
                tip,
                "--",
                file,
            ],
        )?;
        return Ok(json!({"raw":raw,"truncated":truncated}));
    }
    let diff = read_at(
        &p.path,
        &[
            "diff",
            "--no-ext-diff",
            "--no-textconv",
            "--no-renames",
            "--numstat",
            "--raw",
            "-z",
            base,
            tip,
            "--",
        ],
    )?;
    let mut fields = diff.split_terminator('\0');
    let mut files = vec![];
    let mut kinds = HashMap::new();
    while let Some(row) = fields.next() {
        if row.starts_with(':') {
            let path = fields.next().ok_or("无法读取差异文件名。")?;
            kinds.insert(path, row.split_whitespace().last().unwrap_or("M"));
        } else {
            let mut f = row.splitn(3, '\t');
            let (Some(plus), Some(minus), Some(path)) = (f.next(), f.next(), f.next()) else {
                return Err("无法解析文件统计。".into());
            };
            files.push(json!({"path":path,"kind":kinds.get(path),"plus":plus,"minus":minus}));
        }
    }
    let subjects = read_at(
        &p.path,
        &[
            "log",
            "--format=%h %s",
            "-n",
            "101",
            &format!("{base}..{tip}"),
            "--",
        ],
    )?;
    Ok(
        json!({"files":files,"subjects":subjects.lines().take(100).collect::<Vec<_>>(),"more":subjects.lines().count()>100}),
    )
}

#[tauri::command]
pub async fn compare_revisions(
    app: AppHandle,
    project_id: String,
    base: String,
    tip: String,
    file: Option<String>,
) -> Result<Value> {
    background(move || {
        compare(
            &app.state::<App>().project(&project_id)?,
            &base,
            &tip,
            file.as_deref(),
        )
    })
    .await
}

fn file_log(p: &Project, start: &str, path: &str) -> Result<Vec<Value>> {
    require_commit(p, start)?;
    let raw = read_at(
        &p.path,
        &[
            "log",
            "--follow",
            "--no-show-signature",
            "--no-ext-diff",
            "--no-textconv",
            "--format=%H%x00%as%x00%an%x00%s",
            "-z",
            "--name-status",
            "-n",
            "201",
            start,
            "--",
            path,
        ],
    )?;
    let mut fields = raw.split_terminator('\0');
    let mut out = vec![];
    while let Some(sha) = fields.next() {
        if !valid_oid(sha) {
            return Err("无法解析文件历史。".into());
        }
        let mut next = || fields.next().ok_or("提交缺少文件信息。");
        let (date, author, subject) = (next()?, next()?, next()?);
        let kind = next()?.trim_start();
        let from = next()?;
        let name = if kind.starts_with(['R', 'C']) {
            next()?
        } else {
            from
        };
        out.push(json!({"sha":sha,"date":date,"author":author,"subject":subject,"path":name,"kind":kind}));
    }
    Ok(out)
}

#[tauri::command]
pub async fn file_history(
    app: AppHandle,
    project_id: String,
    start: String,
    path: String,
) -> Result<Vec<Value>> {
    background(move || file_log(&app.state::<App>().project(&project_id)?, &start, &path)).await
}

fn blob(p: &Project, oid: &str, path: &str) -> Result<(Vec<u8>, bool)> {
    require_commit(p, oid)?;
    let raw = read_at(&p.path, &["ls-tree", "-z", oid, "--", path])?;
    let (meta, name) = raw
        .strip_suffix('\0')
        .and_then(|s| s.split_once('\t'))
        .ok_or("该版本没有此文件。")?;
    let fields = meta.split_whitespace().collect::<Vec<_>>();
    if name != path
        || fields.len() != 3
        || !matches!(fields[0], "100644" | "100755")
        || fields[1] != "blob"
        || !valid_oid(fields[2])
    {
        return Err("仅支持恢复普通文件。".into());
    }
    let size = read_at(&p.path, &["cat-file", "-s", fields[2]])?
        .parse::<usize>()
        .map_err(|e| e.to_string())?;
    if size > 16 * 1024 * 1024 {
        return Err("历史文件超过 16 MiB，请在终端提取。".into());
    }
    let data = git::git_cmd(&p.path)
        .args(["cat-file", "blob", fields[2]])
        .output()
        .map_err(|e| e.to_string())?;
    if !data.status.success() || data.stdout.len() != size {
        return Err("历史对象读取不完整。".into());
    }
    Ok((data.stdout, fields[0] == "100755"))
}

#[tauri::command]
pub async fn revision_file(
    app: AppHandle,
    project_id: String,
    oid: String,
    source: String,
    path: String,
    expected: Option<String>,
    head: Option<String>,
) -> Result<snapshots::FilePreview> {
    background(move || {
        let state = app.state::<App>();
        let p = state.project(&project_id)?;
        let _guard = expected
            .as_ref()
            .map(|_| workbench::lock_write(&state, &p))
            .transpose()?;
        let (data, exec) = blob(&p, &oid, &source)?;
        let status = git::status(&p)?;
        if status.head != head || status.operation_in_progress {
            return Err("仓库历史已变化或有 Git 操作未完成，请先核对。".into());
        }
        snapshots::historical_file(&state.root, &p, &path, data, exec, expected.as_deref())
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn rename_binary_stats_and_guarded_restore() {
        let dir = tempfile::tempdir().unwrap();
        let root = tempfile::tempdir().unwrap();
        let p = Project {
            git_expected: true,
            id: "test".into(),
            name: "demo".into(),
            path: dir.path().canonicalize().unwrap(),
        };
        let run = |args: &[&str]| read_at(&p.path, args).unwrap();
        run(&["init", "-b", "main"]);
        run(&["config", "user.name", "验收"]);
        run(&["config", "user.email", "test@localhost"]);
        run(&["config", "commit.gpgsign", "false"]);
        let path = "新 名.txt";
        fs::write(p.path.join("old"), "一\n二\n三\n").unwrap();
        run(&["add", "old"]);
        run(&["commit", "-m", "首版"]);
        let base = run(&["rev-parse", "HEAD"]);
        run(&["mv", "old", path]);
        run(&["commit", "-m", "重命名"]);
        fs::write(p.path.join(path), "一\n二\n四\n").unwrap();
        fs::write(p.path.join("binary"), [0, 1, 2]).unwrap();
        run(&["add", "."]);
        run(&["commit", "-m", "调整末行"]);
        let tip = run(&["rev-parse", "HEAD"]);
        let versions = file_log(&p, &tip, path).unwrap();
        assert_eq!(versions.len(), 3);
        assert_eq!(versions[2]["path"], "old");
        let diff = compare(&p, &base, &tip, None).unwrap();
        assert_eq!(diff["files"].as_array().unwrap().len(), 3);
        assert!(diff["files"]
            .as_array()
            .unwrap()
            .iter()
            .any(|f| f["kind"] == "D" && f["path"] == "old"));
        assert!(diff["files"]
            .as_array()
            .unwrap()
            .iter()
            .any(|f| f["plus"] == "-"));
        assert!(compare(&p, &base, &tip, Some(path)).unwrap()["raw"]
            .as_str()
            .unwrap()
            .contains("+四"));
        assert!(compare(&p, "--help", &tip, None).is_err());
        let (data, exec) = blob(&p, &base, "old").unwrap();
        let restore = |version: Option<&str>| {
            snapshots::historical_file(root.path(), &p, path, data.clone(), exec, version)
        };
        let stamp = |preview: &snapshots::FilePreview| {
            serde_json::to_value(preview).unwrap()["version"]
                .as_str()
                .unwrap()
                .to_string()
        };
        let old = stamp(&restore(None).unwrap());
        fs::write(p.path.join(path), "工作中").unwrap();
        assert!(restore(Some(&old)).is_err());
        let fresh = stamp(&restore(None).unwrap());
        restore(Some(&fresh)).unwrap();
        assert_eq!(fs::read(p.path.join(path)).unwrap(), data);
        assert_eq!(run(&["diff", "--cached", "--name-only"]), "");
        let list = serde_json::to_value(snapshots::list(root.path(), &p).unwrap()).unwrap();
        let undo = list["items"][0]["id"].as_str().unwrap();
        let current = snapshots::preview_file(root.path(), &p, undo, path).unwrap();
        snapshots::restore(root.path(), &p, undo, path, &stamp(&current)).unwrap();
        assert_eq!(fs::read_to_string(p.path.join(path)).unwrap(), "工作中");
        assert!(snapshots::historical_file(root.path(), &p, "../x", data, exec, None).is_err());
    }
}
