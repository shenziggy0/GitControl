// Every CLI request must use a single server-side preview, even when no chat history is involved.
use super::{Installed, Kind};
use crate::{
    app::{AgentSession, Result},
    git::Change,
};
use regex::{Regex, RegexBuilder};
use serde::{Deserialize, Serialize};
use std::{
    sync::LazyLock,
    time::{Duration, Instant},
};

const LIMIT: usize = 30_000;
const STALE: &str = "资料或发送目标已变化，请重新预览并确认。";
const BLOCKED: &str = "资料中可能含有敏感文件或凭据，已阻止发送。";

static SENSITIVE: LazyLock<Regex> = LazyLock::new(|| {
    let rules: serde_json::Value =
        serde_json::from_str(include_str!("../../../src/ui/outbound-rules.json")).unwrap();
    let pattern = format!(
        "{}|{}",
        rules["path"].as_str().unwrap(),
        rules["secret"].as_str().unwrap()
    );
    RegexBuilder::new(&pattern)
        .case_insensitive(true)
        .build()
        .unwrap()
});

pub(crate) fn check_text(text: &str) -> Result<()> {
    if SENSITIVE.is_match(text) {
        return Err(BLOCKED.into());
    }
    // Historical snippets are JSON inside JSON. Check escaped keys before clipping the preview.
    if text.contains('\\') {
        static UNICODE: LazyLock<Regex> =
            LazyLock::new(|| Regex::new(r"\\+u([0-9a-fA-F]{4})").unwrap());
        static ESCAPE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r#"\\+(["'/nrt])"#).unwrap());
        let decoded = UNICODE.replace_all(text, |c: &regex::Captures| {
            u32::from_str_radix(&c[1], 16)
                .ok()
                .and_then(char::from_u32)
                .unwrap_or(' ')
                .to_string()
        });
        let normalized = ESCAPE.replace_all(&decoded, |c: &regex::Captures| match &c[1] {
            "n" | "r" | "t" => " ".to_string(),
            _ => c[1].to_owned(),
        });
        if SENSITIVE.is_match(&normalized) {
            return Err(BLOCKED.into());
        }
    }
    Ok(())
}

pub(crate) fn check_payload(text: &str) -> Result<()> {
    if text.trim().is_empty() || text.chars().take(LIMIT + 1).count() > LIMIT {
        return Err("发送资料不能为空或超过 30,000 个字符。".into());
    }
    check_text(text)
}

#[derive(Clone, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Material {
    pub question: String,
    pub purpose: Option<String>,
    pub selected: Vec<Change>,
    pub commit_oid: Option<String>,
    pub paths: Vec<String>,
}

impl Material {
    pub fn validate(&self) -> Result<()> {
        check_payload(&self.question)?;
        match self.purpose.as_deref() {
            None => {}
            Some("audit") if (1..=24).contains(&self.selected.len()) => {}
            Some("commit_message") if !self.selected.is_empty() => {}
            Some("explain_line") if self.paths.iter().any(|p| !p.trim().is_empty()) => {}
            Some("report" | "release") => {}
            _ => return Err("用途或资料范围无效，请重新预览。".into()),
        }
        if self.purpose.is_some() && self.commit_oid.is_some() {
            return Err(STALE.into());
        }
        for change in &self.selected {
            check_text(&change.path)?;
            if let Some(old) = &change.old {
                check_text(old)?;
            }
        }
        for path in &self.paths {
            check_text(path)?;
        }
        Ok(())
    }
}

#[derive(PartialEq, Eq)]
pub(crate) struct Binding {
    pub project: String,
    pub generation: u64,
    pub cli: Option<Installed>,
    pub session: Option<AgentSession>,
    pub material: Material,
}

#[derive(Clone, Serialize)]
pub(crate) struct Preview {
    pub id: String,
    pub text: String,
    pub incomplete: bool,
    pub agent: Option<Kind>,
}

pub(crate) struct Ticket {
    created: Instant,
    binding: Binding,
    preview: Preview,
}

impl Ticket {
    pub fn prepare(binding: Binding, context: &str) -> Result<Self> {
        binding.material.validate()?;
        check_text(context)?;
        // A question must fit in full. Only appended Git context and history may be clipped.
        let question = binding.material.question.as_str();
        if !context.starts_with(question)
            || (binding.material.purpose.is_some() && context != question)
        {
            return Err(STALE.into());
        }
        let text: String = context.chars().take(LIMIT).collect();
        check_payload(&text)?;
        let preview = Preview {
            id: uuid::Uuid::new_v4().to_string(),
            agent: binding.cli.as_ref().map(|c| c.kind),
            incomplete: text.len() != context.len(),
            text,
        };
        Ok(Self {
            created: Instant::now(),
            binding,
            preview,
        })
    }

    pub fn issue(self, slot: &mut Option<Self>) -> Preview {
        let view = self.preview.clone();
        *slot = Some(self);
        view
    }

    pub fn discard(slot: &mut Option<Self>, id: &str) {
        if slot.as_ref().is_some_and(|t| t.preview.id == id) {
            *slot = None;
        }
    }

    pub fn consume(
        slot: &mut Option<Self>,
        id: &str,
        binding: &Binding,
        confirmed: &str,
        fresh: &str,
    ) -> Result<String> {
        if !slot.as_ref().is_some_and(|t| t.preview.id == id) {
            return Err(STALE.into());
        }
        let ticket = slot.take().unwrap();
        if ticket.created.elapsed() > Duration::from_secs(300)
            || &ticket.binding != binding
            || ticket.preview.text != confirmed
            || !ticket.preview.text.chars().eq(fresh.chars().take(LIMIT))
        {
            return Err(STALE.into());
        }
        binding.material.validate()?;
        check_text(fresh)?;
        check_payload(&ticket.preview.text)?;
        Ok(ticket.preview.text)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn request(purpose: Option<&str>) -> Binding {
        let mut material = Material {
            question: "仅用于离线审查的样例".into(),
            purpose: purpose.map(String::from),
            selected: vec![],
            commit_oid: None,
            paths: vec![],
        };
        if matches!(purpose, Some("commit_message" | "audit")) {
            material.selected.push(Change {
                path: "docs/plan.md".into(),
                group: "staged".into(),
                code: "M".into(),
                stamp: "1".into(),
                old: None,
            });
        }
        if purpose == Some("explain_line") {
            material.paths.push("notes.md".to_owned());
        }
        Binding {
            project: "local-example".into(),
            generation: 7,
            cli: None,
            session: None,
            material,
        }
    }

    #[test]
    fn every_purpose_blocks_paths_quoted_keys_and_serialized_patches() {
        for purpose in [
            None,
            Some("audit"),
            Some("commit_message"),
            Some("report"),
            Some("release"),
            Some("explain_line"),
        ] {
            for data in [
                "文件：config/.env.private\n所选内容：示例",
                "assets/key.pem",
                "docs/id_ed25519",
                r#"{"apiKey":"example"}"#,
                r#"{"password" : "x"}"#,
                r#"{"password" : "  local-test"}"#,
                r#"{"token":"　 spaced"}"#,
                r#"{"apiKey":"\t fixture"}"#,
                r#"{"patch":"{\"client_secret\":\"   fixture\"}"}"#,
                r#"{"token":"\u0020example"}"#,
                r#"{"access_token":"sample"}"#,
                r#"{"patch":"+\"secret\": \"sample\""}"#,
                r#"{"\u0074oken":"example"}"#,
            ] {
                let mut binding = request(purpose);
                binding.material.question = data.into();
                assert!(Ticket::prepare(binding, data).is_err());
            }
        }
        let mut old = request(Some("audit"));
        old.material.selected[0].old = Some(".env.local".into());
        assert!(old.material.validate().is_err());
        let mut line = request(Some("explain_line"));
        line.material.paths.push("old/id_rsa".into());
        assert!(line.material.validate().is_err());
        assert!(check_text("描述 api_key 和 token 的用法，未设置值").is_ok());
    }

    #[test]
    fn client_cannot_replace_both_fields_or_replay_a_preview() {
        let mut slot = None;
        let binding = request(Some("report"));
        let text = binding.material.question.clone();
        assert!(Ticket::consume(&mut slot, "no-ticket", &binding, &text, &text).is_err());
        let preview = Ticket::prepare(request(Some("report")), &text)
            .unwrap()
            .issue(&mut slot);
        let mut replaced = request(Some("report"));
        replaced.material.question = "替换后的合成内容".into();
        let changed = &replaced.material.question;
        assert!(Ticket::consume(&mut slot, &preview.id, &replaced, changed, changed).is_err());
        assert!(Ticket::consume(&mut slot, &preview.id, &binding, &text, &text).is_err());
        let preview = Ticket::prepare(request(Some("report")), &text)
            .unwrap()
            .issue(&mut slot);
        assert!(Ticket::consume(&mut slot, "old", &binding, &text, &text).is_err());
        assert_eq!(
            Ticket::consume(&mut slot, &preview.id, &binding, &text, &text).unwrap(),
            text
        );
        assert!(Ticket::consume(&mut slot, &preview.id, &binding, &text, &text).is_err());
    }

    #[test]
    fn simultaneous_sends_consume_one_ticket_only() {
        use std::sync::{Barrier, Mutex};
        let mut slot = None;
        let binding = request(Some("report"));
        let text = &binding.material.question;
        let view = Ticket::prepare(request(Some("report")), text)
            .unwrap()
            .issue(&mut slot);
        let shared = Mutex::new(slot);
        let start = Barrier::new(2);
        std::thread::scope(|scope| {
            let send = || {
                start.wait();
                Ticket::consume(&mut shared.lock().unwrap(), &view.id, &binding, text, text).is_ok()
            };
            let a = scope.spawn(send);
            let b = scope.spawn(send);
            assert_ne!(a.join().unwrap(), b.join().unwrap());
        });
    }

    #[test]
    fn cancellation_revokes_only_the_corresponding_preview() {
        let mut slot = None;
        let binding = request(Some("release"));
        let text = binding.material.question.clone();
        let a = Ticket::prepare(request(Some("release")), &text)
            .unwrap()
            .issue(&mut slot);
        let b = Ticket::prepare(request(Some("release")), &text)
            .unwrap()
            .issue(&mut slot);
        Ticket::discard(&mut slot, &a.id);
        assert!(slot.is_some());
        Ticket::discard(&mut slot, &b.id);
        assert!(Ticket::consume(&mut slot, &b.id, &binding, &text, &text).is_err());
    }

    #[test]
    fn ticket_rejects_changes_in_scope_agent_session_and_age() {
        for case in 0..10 {
            let mut binding = request(Some("audit"));
            let text = binding.material.question.clone();
            let mut slot = None;
            let view = Ticket::prepare(request(Some("audit")), &text)
                .unwrap()
                .issue(&mut slot);
            let mut confirmed = text.clone();
            let mut fresh = text.clone();
            match case {
                0 => binding.project = "different".into(),
                1 => binding.material.purpose = Some("commit_message".into()),
                2 => binding.material.selected[0].stamp = "2".into(),
                3 => binding.generation += 1,
                4 => binding.session = Some(AgentSession::LastExchange("上次问答".into())),
                5 => slot.as_mut().unwrap().created -= Duration::from_secs(301),
                6 => confirmed.push(' '),
                7 => fresh.push(' '),
                8 => binding.material.paths.push("other.md".into()),
                _ => {
                    binding.cli = Some(Installed {
                        kind: Kind::Codex,
                        path: "unused".into(),
                        questions: true,
                    })
                }
            }
            assert!(Ticket::consume(&mut slot, &view.id, &binding, &confirmed, &fresh).is_err());
        }
    }

    #[test]
    fn unicode_limit_applies_to_chat_and_full_analysis_material() {
        let edge = "🌍".repeat(30_000);
        assert!(check_payload(&edge).is_ok());
        assert!(check_payload(&format!("{edge}多")).is_err());
        assert!(check_payload(" ").is_err());
        let mut binding = request(None);
        binding.material.question = edge.clone();
        let long = format!("{edge}附加上下文");
        let mut slot = None;
        let mut original = request(None);
        original.material.question = edge.clone();
        let view = Ticket::prepare(original, &long).unwrap().issue(&mut slot);
        assert!(view.incomplete);
        assert_eq!(view.text, edge);
        assert_eq!(
            Ticket::consume(&mut slot, &view.id, &binding, &edge, &long).unwrap(),
            edge
        );
        assert!(Ticket::prepare(request(None), &format!("{edge} password=sample")).is_err());
        let mut oversized = request(None);
        oversized.material.question = long;
        assert!(oversized.material.validate().is_err());
    }
}
