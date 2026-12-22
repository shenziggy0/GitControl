use crate::{
    git::{self, Change, Status},
    workspace::Project,
};
use serde_json::{json, Value};

pub fn commit_request(
    text: &str,
    status: &Status,
    selected: &[Change],
) -> Option<Result<(Vec<Change>, String), String>> {
    let (intent, description) = text
        .split_once("提交说明：")
        .or_else(|| text.split_once("提交说明:"))
        .map(|(intent, description)| (intent, Some(description)))
        .unwrap_or((text, None));
    let t = intent
        .trim()
        .trim_end_matches(['，', '。', '；', ',', ';'])
        .trim();
    let normalized = t
        .trim_start_matches("请")
        .trim_start_matches("帮我")
        .trim_start_matches("把")
        .trim_start_matches("将");
    let qualified = normalized.starts_with("提交")
        || (normalized.contains("提交")
            && ["已暂存", "全部改动", "所有改动", "选中", "当前改动"]
                .iter()
                .any(|prefix| normalized.starts_with(prefix)))
        || (t.starts_with("把") && t.ends_with("提交"));
    let question = [
        "?",
        "？",
        "是否",
        "可以提交吗",
        "能提交吗",
        "怎么",
        "如何",
        "为什么",
        "能否",
        "不要",
        "先别",
        "如果",
        "建议",
        "分析",
        "检查",
        "判断",
        "能不能",
        "要不要",
        "可不可以",
        "先看",
    ];
    if !qualified || question.iter().any(|word| t.contains(word)) {
        return None;
    }
    if [
        "推送",
        "强推",
        "强制",
        "修改上次",
        "修订",
        "回滚",
        "撤销",
        "amend",
        "reset",
        "push",
        "合并",
    ]
    .iter()
    .any(|word| t.contains(word))
    {
        return Some(Err("请单独明确这次要创建的本地提交及其范围。".into()));
    }
    let staged = t.contains("已暂存") || t.contains("暂存区") || t == "提交暂存改动";
    let all = [
        "提交全部改动",
        "提交所有改动",
        "提交所有更改",
        "全部改动提交",
        "所有改动提交",
        "所有更改提交",
    ]
    .contains(&normalized);
    let explicit_paths: Vec<_> = status
        .files
        .iter()
        .filter(|c| {
            t.contains(&format!("`{}`", c.path)) || t.ends_with(&format!("提交 {}", c.path))
        })
        .cloned()
        .collect();
    let scope = if t.contains("选中")
        || (!selected.is_empty()
            && [
                "提交",
                "请提交",
                "帮我提交",
                "提交这些改动",
                "提交这些",
                "把这些改动提交",
            ]
            .contains(&t))
    {
        selected
            .iter()
            .filter(|c| !staged || c.group == "staged")
            .cloned()
            .collect()
    } else if staged {
        status
            .files
            .iter()
            .filter(|c| c.group == "staged")
            .cloned()
            .collect()
    } else if all {
        status
            .files
            .iter()
            .filter(|c| c.group != "conflict")
            .cloned()
            .collect()
    } else {
        explicit_paths
    };
    if scope.is_empty() {
        return Some(Err(
            "请在工作区选中改动，再说“提交选中的改动”，或明确指定“提交已暂存的改动”。".into(),
        ));
    }
    let message = description
        .map(|s| s.trim().trim_matches(['「', '」', '“', '”']).to_owned())
        .unwrap_or_else(|| {
            if scope.len() == 1 {
                format!("更新 {}", scope[0].path.replace(['\n', '\r'], " "))
            } else {
                format!("更新 {} 项工作区改动", scope.len())
            }
        });
    Some(Ok((scope, message)))
}

pub fn commit_context(p: &Project, oid: &str) -> Result<Value, String> {
    const FILE_LIMIT: usize = 40;
    const DIFF_FILE_LIMIT: usize = 3;
    const DIFF_CHAR_LIMIT: usize = 1600;
    let commit = git::commit_summary(p, oid)?;
    let files = git::commit_files(p, oid)?;
    // Reject protected names before reading any historical patch, including a rename source.
    for file in &files {
        super::outbound::check_text(&file["path"])?;
    }
    super::outbound::check_text(&commit.subject)?;
    let excerpts = files
        .iter()
        .take(DIFF_FILE_LIMIT)
        .map(|file| {
            let path = &file["path"];
            let diff = git::patch(p, Some(oid), path, "")?;
            super::outbound::check_text(&diff)?;
            Ok(json!({"path":path, "patch":diff.chars().take(DIFF_CHAR_LIMIT).collect::<String>()}))
        })
        .collect::<Result<Vec<_>, String>>()?;
    Ok(json!({
        "sha":commit.sha,
        "subject":commit.subject.chars().take(500).collect::<String>(),
        "author":commit.author.chars().take(160).collect::<String>(),
        "date":commit.date,
        "file_count":files.len(),
        "files":&files[..files.len().min(FILE_LIMIT)],
        "diff_excerpts":excerpts,
        "coverage":"文件清单最多 40 项，提供前 3 个文件的差异片段，每个最多 1600 字符。合并提交相对第一父提交。"
    }))
}
