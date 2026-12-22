use crate::agent::outbound::{Binding, Material, Preview, Ticket};
use crate::{
    agent,
    app::{active_agent, background, AgentChoices, AgentSession, App, Request, Result},
    git,
};
use serde_json::{json, Value};
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc, Mutex,
};
use tauri::{ipc::Channel, AppHandle, Manager, State};

#[tauri::command]
pub async fn agent_list(app: AppHandle) -> Result<AgentChoices> {
    background(move || {
        let installed = agent::discover();
        let state = app.state::<App>();
        let settings = state.settings.lock().unwrap();
        let mut cached = state.installed_agents.lock().unwrap();
        let selected = active_agent(settings.agent_kind, &installed);
        if active_agent(settings.agent_kind, &cached) != selected {
            state.reset_agent_sessions();
        }
        let choices = AgentChoices {
            options: installed
                .iter()
                .map(|cli| agent::Choice {
                    kind: cli.kind,
                    label: cli.kind.label(),
                    questions: cli.questions,
                })
                .collect(),
            selected: selected.map(|cli| cli.kind),
        };
        *cached = installed;
        Ok(choices)
    })
    .await
}

#[tauri::command]
pub fn agent_select(state: State<App>, kind: agent::Kind) -> Result<()> {
    state.update(|settings| {
        if !state
            .installed_agents
            .lock()
            .unwrap()
            .iter()
            .any(|cli| cli.kind == kind)
        {
            return Err("此 Agent 已不可用，请重新打开问答。".into());
        }
        settings.agent_kind = Some(kind);
        Ok(())
    })
}

// Prepare and recheck the same text so a stale confirmation cannot include new data.
fn chat_context(
    state: &App,
    project: &crate::workspace::Project,
    snapshot: &git::Status,
    question: &str,
    selected: &[git::Change],
    commit_oid: Option<&str>,
    session: Option<&AgentSession>,
) -> Result<String> {
    let referenced = commit_oid
        .filter(|oid| !oid.is_empty())
        .map(|oid| agent::commit_context(project, oid))
        .transpose()
        .map_err(|_| "无法读取引用的提交，请重新选择或移除引用。".to_string())?;
    let mut refs = state
        .remotes
        .lock()
        .unwrap()
        .iter()
        .filter(|(k, _)| k.starts_with(&format!("{}/", project.id)))
        .map(|(_, r)| json!({"remote":r.name,"timestamp":r.timestamp,"refs":r.refs}))
        .collect::<Vec<_>>();
    refs.sort_by_cached_key(|r| r.to_string());
    let status = json!({"branch":snapshot.branch,"head":snapshot.head,
        "files":snapshot.files.iter().take(100).map(|f|json!({"path":f.path,"group":f.group})).collect::<Vec<_>>(),
        "total_rows":snapshot.files.len(),"remote_last_verified":refs});
    Ok(compose_chat(
        question,
        &status,
        selected,
        referenced.as_ref(),
        session,
    ))
}

fn compose_chat(
    question: &str,
    status: &Value,
    selected: &[git::Change],
    referenced: Option<&Value>,
    session: Option<&AgentSession>,
) -> String {
    let mut context = format!(
        "{question}\n\n本机 Git 读出的资料：{status}\n用户选中的文件：{}",
        serde_json::to_string(selected).unwrap_or_default()
    );
    if let Some(commit) = referenced {
        context.push_str(&format!(
            "\n用户引用的历史提交资料：{commit}\n问题中的「这次提交」指该历史提交。"
        ));
    }
    if let Some(AgentSession::LastExchange(exchange)) = session {
        context.push_str(&format!("\n\n上一轮问答（供参考）：\n{exchange}"));
    }
    context
}

fn build_context(
    state: &App,
    project: &crate::Project,
    snapshot: &git::Status,
    material: &Material,
    session: Option<&AgentSession>,
) -> Result<String> {
    material.validate()?;
    if !material
        .selected
        .iter()
        .all(|change| snapshot.files.contains(change))
    {
        return Err("选中的改动已变化，请重新选择。".into());
    }
    if material.purpose.is_some() {
        Ok(material.question.clone())
    } else {
        chat_context(
            state,
            project,
            snapshot,
            &material.question,
            &material.selected,
            material.commit_oid.as_deref(),
            session,
        )
    }
}

#[tauri::command]
pub async fn agent_prepare(
    app: AppHandle,
    project_id: String,
    material: Material,
) -> Result<Option<Preview>> {
    background(move || {
        let state = app.state::<App>();
        let project = state.project(&project_id)?;
        let snapshot = git::status(&project)?;
        if material.purpose.is_none()
            && agent::commit_request(&material.question, &snapshot, &material.selected).is_some()
        {
            return Ok(None);
        }
        let (cli, generation) = {
            let settings = state.settings.lock().unwrap();
            let installed = state.installed_agents.lock().unwrap();
            (
                active_agent(settings.agent_kind, &installed).cloned(),
                state.agent_generation.load(Ordering::SeqCst),
            )
        };
        let session = if material.purpose.is_none() {
            state.sessions.lock().unwrap().get(&project_id).cloned()
        } else {
            None
        };
        let context = build_context(&state, &project, &snapshot, &material, session.as_ref())?;
        let ticket = Ticket::prepare(
            Binding {
                project: project_id,
                cli,
                generation,
                session,
                material,
            },
            &context,
        )?;
        let view = ticket.issue(&mut state.agent_preview.lock().unwrap());
        Ok(Some(view))
    })
    .await
}

#[tauri::command]
pub fn agent_discard_preview(state: State<App>, preview_id: String) {
    Ticket::discard(&mut state.agent_preview.lock().unwrap(), &preview_id);
}

#[tauri::command]
pub async fn agent_send(
    app: AppHandle,
    project_id: String,
    request_id: String,
    material: Material,
    preview_id: Option<String>,
    confirmed: Option<String>,
    events: Channel<Value>,
) -> Result<()> {
    let analysis = material.purpose.is_some();
    let local = !analysis && preview_id.is_none() && confirmed.is_none();
    if !local && (preview_id.is_none() || confirmed.is_none()) {
        return Err("请先预览并确认资料。".into());
    }
    let request = Request {
        pid: Arc::new(Mutex::new(None)),
        canceled: Arc::new(AtomicBool::new(false)),
        writes: Arc::new(AtomicBool::new(false)),
        id: request_id.clone(),
    };
    let (project, cli, generation, session) = {
        let state = app.state::<App>();
        let mut agents = state.agents.lock().unwrap();
        let project = state.project(&project_id)?;
        if agents.contains_key(&project_id) {
            return Err("当前项目已有请求正在处理。".into());
        }
        agents.insert(project_id.clone(), request.clone());
        let settings = state.settings.lock().unwrap();
        let installed = state.installed_agents.lock().unwrap();
        let session = if analysis {
            None
        } else {
            state.sessions.lock().unwrap().get(&project_id).cloned()
        };
        (
            project,
            active_agent(settings.agent_kind, &installed).cloned(),
            state.agent_generation.load(Ordering::SeqCst),
            session,
        )
    };
    background(move || {
        let state = app.state::<App>();
        let result = (|| {
            let key = format!("{project_id}/{request_id}");
            let prior = state.journal.lock().unwrap().get(&key).cloned();
            if let Some(record) = prior {
                if let Some(id) = record.outcome {
                    let _ =
                        events.send(json!({"kind":"commit","oid":id,"message":"此请求已提交。"}));
                    return Ok(());
                }
                return Err("上次提交结果待核查，请检查当前历史与暂存区。".into());
            }
            let snapshot = git::status(&project)?;
            if local {
                let (changes, message) =
                    agent::commit_request(&material.question, &snapshot, &material.selected)
                        .ok_or("请先预览并确认资料。")??;
                request.writes.store(true, Ordering::SeqCst);
                if request.canceled.load(Ordering::SeqCst) {
                    return Err("已取消本次请求。".into());
                }
                let oid =
                    state.commit_selected(&project, &request_id, &snapshot, &changes, &message)?;
                let _ = events.send(json!({"kind":"commit","oid":oid,"message":message}));
                Ok(())
            } else {
                if request.canceled.load(Ordering::SeqCst) {
                    return Err("已停止回答。".into());
                }
                let fresh =
                    build_context(&state, &project, &snapshot, &material, session.as_ref())?;
                let binding = Binding {
                    project: project_id.clone(),
                    generation,
                    cli: cli.clone(),
                    session: session.clone(),
                    material,
                };
                let context = Ticket::consume(
                    &mut state.agent_preview.lock().unwrap(),
                    preview_id.as_deref().unwrap_or_default(),
                    &binding,
                    confirmed.as_deref().unwrap_or_default(),
                    &fresh,
                )?;
                let cli = cli.ok_or("没有找到可用的 Agent CLI。")?;
                if !cli.questions {
                    return Err(format!("{} 已安装，可以在终端中使用。", cli.kind.label()));
                }
                let session_id = match session {
                    Some(AgentSession::Native(ref id)) => Some(id.as_str()),
                    _ => None,
                };
                let _ = events.send(json!({"kind":"started","agent":cli.kind.label()}));
                // Ordinary questions must not give a CLI the repository as an additional data source.
                let isolated = tempfile::tempdir().map_err(|e| e.to_string())?;
                let mut agent_project = project.clone();
                agent_project.path = isolated.path().to_path_buf();
                if request.canceled.load(Ordering::SeqCst)
                    || generation != state.agent_generation.load(Ordering::SeqCst)
                {
                    return Err("请求已停止或 Agent 已变化，请重新确认。".into());
                }
                let reply = agent::answer(
                    &agent_project,
                    &cli,
                    session_id,
                    &context,
                    |text| {
                        let _ = events.send(json!({"kind":"delta","text":text}));
                    },
                    &request.pid,
                    &request.canceled,
                )
                .map_err(|error| {
                    if cli.kind.needs_login(&error) {
                        let _ = events.send(json!({"kind":"auth_required"}));
                        "请先在 Agent 问答中登录 Antigravity，再重新发送。".into()
                    } else if cli.kind == agent::Kind::Antigravity
                        && error
                            .to_ascii_lowercase()
                            .contains("authentication failed or timed out")
                    {
                        "Antigravity 暂时无法确认本机登录状态。请稍后重新发送。".into()
                    } else {
                        error
                    }
                })?;
                if !analysis {
                    let settings = state.settings.lock().unwrap();
                    if state.agent_generation.load(Ordering::SeqCst) == generation
                        && settings.projects.iter().any(|p| p.id == project_id)
                        && !request.canceled.load(Ordering::SeqCst)
                    {
                        let session =
                            reply
                                .session_id
                                .map(AgentSession::Native)
                                .unwrap_or_else(|| {
                                    let question = binding
                                        .material
                                        .question
                                        .chars()
                                        .take(1500)
                                        .collect::<String>();
                                    let text = reply.text.chars().take(2500).collect::<String>();
                                    AgentSession::LastExchange(format!(
                                        "用户：{question}\nAgent：{text}"
                                    ))
                                });
                        state
                            .sessions
                            .lock()
                            .unwrap()
                            .insert(project_id.clone(), session);
                    }
                }
                Ok(())
            }
        })();
        state.agents.lock().unwrap().remove(&project_id);
        result
    })
    .await
}
#[tauri::command]
pub fn agent_cancel(state: State<App>, project_id: String, request_id: String) -> Result<()> {
    if let Some(r) = state
        .agents
        .lock()
        .unwrap()
        .get(&project_id)
        .filter(|r| r.id == request_id)
    {
        if r.writes.load(Ordering::SeqCst) {
            return Err("提交正在完成，请等待结果。".into());
        }
        r.canceled.store(true, Ordering::SeqCst);
        agent::stop(&r.pid);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn complete_question_precedes_history_and_git_context_at_the_limit() {
        let session = AgentSession::LastExchange("对话".repeat(2000));
        for length in [29_999, 30_000, 30_001] {
            let question = "🌕".repeat(length - 2) + "结尾";
            let context = compose_chat(
                &question,
                &json!({"branch":"main"}),
                &[],
                Some(&json!({"subject":"演示"})),
                Some(&session),
            );
            let binding = Binding {
                project: "demo".into(),
                cli: None,
                generation: 1,
                session: Some(session.clone()),
                material: Material {
                    question: question.clone(),
                    purpose: None,
                    selected: vec![],
                    commit_oid: None,
                    paths: vec![],
                },
            };
            let result = Ticket::prepare(binding, &context);
            if length > 30_000 {
                assert!(result.is_err());
                continue;
            }
            let view = result.unwrap().issue(&mut None);
            assert!(view.text.starts_with(&question));
            assert!(view.text.ends_with("结尾") || view.text.ends_with("结尾\n"));
            assert!(view.incomplete);
            assert_eq!(view.text.chars().count(), 30_000);
        }
    }
}
