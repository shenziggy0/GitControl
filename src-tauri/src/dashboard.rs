use super::*;
use std::io::Write;

fn stack(path: &Path) -> Vec<&'static str> {
    [
        ("Cargo.toml", "Rust"),
        ("src-tauri/Cargo.toml", "Tauri"),
        ("package.json", "Node.js"),
        ("tsconfig.json", "TypeScript"),
        ("go.mod", "Go"),
        ("pyproject.toml", "Python"),
        ("requirements.txt", "Python"),
        ("Package.swift", "Swift"),
        ("build.gradle.kts", "Gradle"),
        ("build.gradle", "Gradle"),
        ("pom.xml", "Java"),
        ("pubspec.yaml", "Dart"),
    ]
    .into_iter()
    .filter_map(|(file, name)| path.join(file).is_file().then_some(name))
    .fold(vec![], |mut list, name| {
        if !list.contains(&name) {
            list.push(name)
        }
        list
    })
}

#[tauri::command]
pub async fn project_insights(app: AppHandle, project_id: String) -> Result<Value> {
    background(move || {
        let state = app.state::<App>();
        let p = state.project(&project_id)?;
        let prefix = format!("{project_id}/");
        let cache = state
            .remotes
            .lock()
            .unwrap()
            .iter()
            .filter(|(key, _)| key.starts_with(&prefix))
            .map(|(k, v)| (k.clone(), v.clone()))
            .collect();
        let summary = state.read_summary(&p, &cache)?;
        let last = summary
            .head
            .as_ref()
            .map(|oid| {
                git::read_at(
                    &p.path,
                    &[
                        "show",
                        "--no-patch",
                        "--no-show-signature",
                        "--format=%ct%x00%s",
                        oid,
                        "--",
                    ],
                )
            })
            .transpose()?;
        let (time, subject) = last
            .as_deref()
            .and_then(|s| s.split_once('\0'))
            .unwrap_or(("0", ""));
        Ok(json!({
            "status":summary,"stack":stack(&p.path),
            "last":time.parse::<u64>().unwrap_or_default(),"subject":subject
        }))
    })
    .await
}

fn commits(p: &Project, from: u64, to: u64) -> Result<Value> {
    if to <= from || to - from > 367 * 86400 || to > 4102444800 {
        return Err("请选择一年以内的时间段。".into());
    }
    let raw = git::read_at(
        &p.path,
        &[
            "log",
            "--no-show-signature",
            "--format=%H%x00%ct%x00%an%x00%s",
            "--max-count=2001",
            &format!("--since-as-filter=@{from}"),
            &format!("--until=@{}", to - 1),
            "--branches",
            "--",
        ],
    )?;
    let entries=raw.lines().take(2000).filter_map(|line|{
        let mut f=line.splitn(4,'\0');
        let (sha,ts,author,subject)=(f.next()?,f.next()?.parse::<u64>().ok()?,f.next()?,f.next()?);
        (ts>=from && ts<to).then(||json!({"sha":sha,"ts":ts,"author":author,"subject":subject.chars().take(400).collect::<String>()}))
    }).collect::<Vec<_>>();
    let common = p.path.join(git::read_at(&p.path, &["rev-parse", "--git-common-dir"])?)
        .canonicalize().map_err(|err| err.to_string())?;
    Ok(json!({"entries":entries,"more":raw.lines().count()>2000,"common":common}))
}
#[tauri::command]
pub async fn activity_log(app: AppHandle, project_id: String, from: u64, to: u64) -> Result<Value> {
    background(move || {
        let state = app.state::<App>();
        let p = state.project(&project_id)?;
        let log = commits(&p, from, to)?;
        state.observe_kind(&p, "git")?;
        Ok(log)
    })
    .await
}

#[tauri::command]
pub async fn export_markdown(app: AppHandle, body: String) -> Result<bool> {
    background(move || {
        let Some(file) = app
            .dialog()
            .file()
            .set_file_name("GitControl.md")
            .add_filter("Markdown", &["md"])
            .blocking_save_file()
        else {
            return Ok(false);
        };
        let path = file.into_path().map_err(|e| e.to_string())?;
        if path.extension().is_none_or(|ext| ext != "md") {
            return Err("请保存为 .md 文件。".into());
        }
        let mut tmp = tempfile::NamedTempFile::new_in(path.parent().ok_or("缺少保存目录")?)
            .map_err(|e| e.to_string())?;
        tmp.write_all(body.as_bytes()).map_err(|e| e.to_string())?;
        tmp.persist(path).map_err(|e| e.to_string())?;
        Ok(true)
    })
    .await
}

#[tauri::command]
pub async fn project_launch(app: AppHandle, project_id: String, editor: String) -> Result<()> {
    background(move || {
        let p = app.state::<App>().project(&project_id)?;
        let mut cmd = std::process::Command::new("/usr/bin/open");
        match editor.as_str() {
            "Finder" => {}
            "Cursor" | "Visual Studio Code" => {
                cmd.args(["-a", &editor]);
            }
            _ => return Err("不支持的编辑器。".into()),
        }
        if !p.path.is_dir() {
            return Err("项目目录已被移走。".into());
        }
        if cmd
            .arg(p.path)
            .status()
            .map_err(|e| e.to_string())?
            .success()
        {
            Ok(())
        } else {
            Err(format!("无法打开 {editor}，请检查是否已安装。"))
        }
    })
    .await
}

fn github_slug(url: &str) -> Option<String> {
    let path = [
        "git@github.com:",
        "https://github.com/",
        "ssh://git@github.com/",
    ]
    .iter()
    .find_map(|prefix| url.strip_prefix(prefix))?
    .trim_end_matches('/');
    let path = path.strip_suffix(".git").unwrap_or(path);
    let (owner, repo) = path.split_once('/')?;
    [owner, repo]
        .iter()
        .all(|part| {
            !part.is_empty()
                && *part != "."
                && *part != ".."
                && part
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"-._".contains(&b))
        })
        .then(|| path.to_owned())
}

fn github_feed(p: &Project, category: &str) -> Result<Value> {
    let (endpoint,filter)=match category{
        "prs"=>("pulls?state=open&per_page=30","[.[]|{title,url:.html_url,meta:(.user.login+\" · #\"+(.number|tostring))}]"),
        "issues"=>("issues?state=open&per_page=50","[.[]|select(.pull_request==null)|{title,url:.html_url,meta:(.user.login+\" · #\"+(.number|tostring))}]"),
        "runs"=>("actions/runs?per_page=30","[.workflow_runs[]|{title:.display_title,url:.html_url,meta:(.name+\" · \"+(.conclusion//.status))}]"),
        "releases"=>("releases?per_page=30","[.[]|{title:(.name//.tag_name),url:.html_url,meta:.tag_name}]"),
        _=>return Err("未知 GitHub 栏目。".into())
    };
    let url = git::read_at(&p.path, &["remote", "get-url", "origin"])
        .map_err(|_| "此仓库没有 origin 远端。")?;
    let slug = github_slug(&url).ok_or("仅支持指向 github.com 的 origin。")?;
    let mut gh = git::command("gh", Path::new("/"));
    gh.env("GH_PROMPT_DISABLED", "1")
        .env("GH_NO_UPDATE_NOTIFIER", "1")
        .args([
            "api",
            "--hostname",
            "github.com",
            &format!("repos/{slug}/{endpoint}"),
            "--jq",
            filter,
        ]);
    let data =
        git::output(gh, 20).map_err(|error| format!("请检查 gh、登录状态与仓库权限。{error}"))?;
    let items: Vec<Value> = serde_json::from_str(&data).map_err(|_| "GitHub 返回内容无法解析。")?;
    Ok(json!({"slug":slug,"items":items}))
}
#[tauri::command]
pub async fn github_items(app: AppHandle, project_id: String, category: String) -> Result<Value> {
    background(move || github_feed(&app.state::<App>().project(&project_id)?, &category)).await
}
#[tauri::command]
pub async fn github_open(url: String) -> Result<()> {
    if !url.starts_with("https://github.com/") || url.contains(char::is_control) {
        return Err("无效的 GitHub 链接。".into());
    }
    background(move || {
        if std::process::Command::new("/usr/bin/open")
            .arg(url)
            .status()
            .map_err(|e| e.to_string())?
            .success()
        {
            Ok(())
        } else {
            Err("无法打开 GitHub。".into())
        }
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn github_urls() {
        for url in [
            "https://github.com/abc/hello.git",
            "git@github.com:abc/hello",
            "ssh://git@github.com/abc/hello.git",
        ] {
            assert_eq!(github_slug(url).as_deref(), Some("abc/hello"))
        }
        for url in [
            "https://github.com.other/abc/hello",
            "git@github.com:x/../hello",
            "https://github.com/a/b?token=1",
        ] {
            assert!(github_slug(url).is_none())
        }
    }
    #[test]
    #[ignore = "仅手动验证当前项目真实 GitHub 读取"]
    fn live_github() {
        let p = Project {
            git_expected: true,
            id: "check".into(),
            path: Path::new(env!("CARGO_MANIFEST_DIR"))
                .parent()
                .unwrap()
                .into(),
            name: "GitControl".into(),
        };
        for name in ["prs", "issues", "runs", "releases"] {
            let feed = github_feed(&p, name).unwrap();
            println!("{} {}", name, feed["items"].as_array().unwrap().len());
        }
    }
    #[test]
    fn log_dates() {
        let dir = tempfile::tempdir().unwrap();
        let p = Project {
            git_expected: true,
            id: "test".into(),
            path: dir.path().into(),
            name: "临时项目".into(),
        };
        git::read_at(&p.path, &["init", "-b", "main"]).unwrap();
        let now = git::now();
        assert_eq!(
            commits(&p, now - 600, now + 600).unwrap()["entries"],
            json!([])
        );
        git::read_at(
            &p.path,
            &[
                "-c",
                "user.name=测试",
                "-c",
                "user.email=test@localhost",
                "-c",
                "commit.gpgsign=false",
                "commit",
                "--allow-empty",
                "-m",
                "初始提交",
            ],
        )
        .unwrap();
        git::read_at(&p.path, &["branch", "other"]).unwrap();
        assert_eq!(
            commits(&p, now - 600, now + 600).unwrap()["entries"]
                .as_array()
                .unwrap()
                .len(),
            1
        );
        assert_eq!(
            commits(&p, now - 1200, now - 600).unwrap()["entries"],
            json!([])
        );
        let linked = dir.path().join("linked");
        git::read_at(
            &p.path,
            &["worktree", "add", "--detach", linked.to_str().unwrap(), "HEAD"],
        ).unwrap();
        let other = Project { path: linked, ..p.clone() };
        let primary = commits(&p, now - 600, now + 600).unwrap();
        let secondary = commits(&other, now - 600, now + 600).unwrap();
        assert!(primary["common"].is_string());
        assert_eq!(primary["common"],secondary["common"]);
        assert_eq!(primary["entries"],secondary["entries"]);
    }
}
