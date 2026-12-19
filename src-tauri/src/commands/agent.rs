use crate::{
    agent, git,
    app::{
        active_agent, background, AgentChoices, AgentSession, App, Request, Result,
    },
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

#[tauri::command]
pub async fn agent_send(
    app: AppHandle,
    project_id: String,
    request_id: String,
    question: String,
    selected: Vec<git::Change>,
    commit_oid: Option<String>,
    purpose: Option<String>,
    events: Channel<Value>,
) -> Result<()> {
    let analysis = matches!(purpose.as_deref(), Some("audit" | "report" | "release"));
    if analysis && (question.is_empty() || question.len() > 128 * 1024) {
        return Err("分析资料为空或过长。".into());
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
        let session = if analysis || purpose.as_deref() == Some("commit_message") {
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
    background(move||{
        let state=app.state::<App>();
        let result=(||{
            let key=format!("{project_id}/{request_id}");
                let prior=state.journal.lock().unwrap().get(&key).cloned();
                if let Some(record)=prior {
                    if let Some(id)=record.outcome {
                        let _=events.send(json!({"kind":"commit","oid":id,"message":"此请求已提交。"}));
                        return Ok(())
                    }
                    return Err("上次提交结果待核查，请检查当前历史与暂存区。".into())
                }
            let snapshot=git::status(&project)?;
            let commit = if purpose.is_none() { agent::commit_request(&question,&snapshot,&selected) } else { None };
            if let Some(commit)=commit {
                let (changes,message)=commit?;
                request.writes.store(true,Ordering::SeqCst);
                if request.canceled.load(Ordering::SeqCst){return Err("已取消本次请求。".into())}
                let oid = state.commit_selected(&project, &request_id, &snapshot, &changes, &message)?;
                let _ = events.send(json!({"kind":"commit","oid":oid,"message":message}));
                Ok(())
            }else{
                if request.canceled.load(Ordering::SeqCst){return Err("已停止回答。".into())}
                let referenced=commit_oid.as_deref().filter(|oid|!oid.is_empty())
                    .map(|oid|agent::commit_context(&project,oid))
                    .transpose()
                    .map_err(|_|"无法读取引用的提交，请重新选择或移除引用。".to_string())?;
                if request.canceled.load(Ordering::SeqCst){return Err("已停止回答。".into())}
                let refs=state.remotes.lock().unwrap().iter().filter(|(k,_)|k.starts_with(&format!("{project_id}/")))
                    .map(|(_,r)|json!({"remote":r.name,"timestamp":r.timestamp,"refs":r.refs})).collect::<Vec<_>>();
                let status=json!({"branch":snapshot.branch,"head":snapshot.head,"files":snapshot.files.iter().take(100).map(|f|json!({"path":f.path,"group":f.group})).collect::<Vec<_>>(),"total_rows":snapshot.files.len(),"remote_last_verified":refs});
                let mut context=format!("用户问题：{question}\n\n本机 Git 读出的资料：{status}\n用户选中的文件：{}",serde_json::to_string(&selected).unwrap_or_default());
                if let Some(commit)=referenced {
                    context.push_str(&format!("\n用户引用的历史提交资料：{commit}\n问题中的「这次提交」指该历史提交。"));
                }
                if purpose.as_deref() == Some("commit_message") {
                    if selected.is_empty() || !selected.iter().all(|change| snapshot.files.contains(change)) {
                        return Err("选中的改动已变化，请重新选择。".into());
                    }
                    for change in selected.iter().take(12) {
                        let patch = git::patch(&project, None, &change.path, &change.group)?;
                        context.push_str(&format!("\n{}（{}）\n{}", change.path, change.group, patch.chars().take(2200).collect::<String>()));
                    }
                }
                let cli = cli.ok_or("没有找到可用的 Agent CLI。")?;
                if !cli.questions {
                    return Err(format!("{} 已安装，可以在终端中使用。", cli.kind.label()));
                }
                let session_id = match session {
                    Some(AgentSession::Native(ref id)) => Some(id.as_str()),
                    Some(AgentSession::LastExchange(ref exchange)) => {
                        context = format!("上一轮问答（供参考）：\n{exchange}\n\n{context}");
                        None
                    }
                    None => None,
                };
                let _ = events.send(json!({"kind":"started","agent":cli.kind.label()}));
                // Standalone analysis receives only the confirmed text, without
                // project status, previous sessions or the repository as cwd.
                let isolated=if analysis {Some(tempfile::tempdir().map_err(|e|e.to_string())?)}else{None};
                let mut agent_project=project.clone();
                if let Some(dir)=isolated.as_ref(){
                    agent_project.path=dir.path().to_path_buf();
                    context=question.clone();
                }
                let reply = agent::answer(
                    &agent_project, &cli, session_id, &context,
                    |text| { let _ = events.send(json!({"kind":"delta","text":text})); },
                    &request.pid, &request.canceled,
                ).map_err(|error| {
                    if cli.kind.needs_login(&error) {
                        let _ = events.send(json!({"kind":"auth_required"}));
                        "请先在 Agent 问答中登录 Antigravity，再重新发送。".into()
                    } else if cli.kind == agent::Kind::Antigravity && error.to_ascii_lowercase().contains("authentication failed or timed out") {
                        "Antigravity 暂时无法确认本机登录状态。请稍后重新发送。".into()
                    } else {
                        error
                    }
                })?;
                if !analysis && purpose.as_deref() != Some("commit_message") {
                    let settings = state.settings.lock().unwrap();
                    if state.agent_generation.load(Ordering::SeqCst) == generation
                        && settings.projects.iter().any(|p| p.id == project_id)
                        && !request.canceled.load(Ordering::SeqCst)
                    {
                        let session = reply.session_id.map(AgentSession::Native).unwrap_or_else(|| {
                            let question = question.chars().take(1500).collect::<String>();
                            let text = reply.text.chars().take(2500).collect::<String>();
                            AgentSession::LastExchange(format!("用户：{question}\nAgent：{text}"))
                        });
                        state.sessions.lock().unwrap().insert(project_id.clone(), session);
                    }
                }
                Ok(())
            }
        })();
        state.agents.lock().unwrap().remove(&project_id);
        result
    }).await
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
