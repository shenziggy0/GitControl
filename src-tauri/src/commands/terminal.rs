use crate::{
    agent,
    app::{active_agent, App, Result, AGENT_LOGIN_TERMINAL},
    terminal,
};
use serde_json::Value;
use tauri::{ipc::Channel, State};

#[tauri::command]
pub fn terminal_open(
    state: State<App>,
    project_id: String,
    rows: u16,
    cols: u16,
    events: Channel<Value>,
) -> Result<String> {
    let mut sessions = state.terminal.lock().unwrap();
    let project = state.project(&project_id)?;
    let terminal = terminal::Terminal::open(&project.path, rows, cols, events)?;
    let id = terminal.id.clone();
    sessions.insert(project_id, terminal);
    Ok(id)
}
#[tauri::command]
pub fn terminal_write(state: State<App>, project_id: String, id: String, data: String) -> Result<()> {
    let mut sessions = state.terminal.lock().unwrap();
    sessions
        .get_mut(&project_id)
        .filter(|t| t.id == id)
        .ok_or("终端已关闭。")?
        .write(&data)
}
#[tauri::command]
pub fn terminal_resize(
    state: State<App>,
    project_id: String,
    id: String,
    rows: u16,
    cols: u16,
) -> Result<()> {
    let sessions = state.terminal.lock().unwrap();
    sessions
        .get(&project_id)
        .filter(|t| t.id == id)
        .ok_or("终端已关闭。")?
        .resize(rows, cols)
}
#[tauri::command]
pub fn terminal_close(state: State<App>, project_id: String, id: String) {
    let mut sessions = state.terminal.lock().unwrap();
    if sessions.get(&project_id).is_some_and(|t| t.id == id) {
        sessions.remove(&project_id);
    }
}

#[tauri::command]
pub fn agent_login_open(
    state: State<App>,
    rows: u16,
    cols: u16,
    events: Channel<Value>,
) -> Result<String> {
    let path = state
        .installed_agents
        .lock()
        .unwrap()
        .iter()
        .find(|cli| cli.kind == agent::Kind::Antigravity)
        .map(|cli| cli.path.clone())
        .ok_or("找不到 Antigravity CLI。")?;
    let mut command = portable_pty::CommandBuilder::new(path.as_os_str());
    command.args(["acp", "--login"]);
    command.cwd(std::env::temp_dir());
    command.env("PATH", agent::cli_path(&path));
    open_agent_terminal(state, command, rows, cols, events)
}

#[tauri::command]
pub fn agent_terminal_open(
    state: State<App>,
    project_id: String,
    rows: u16,
    cols: u16,
    events: Channel<Value>,
) -> Result<String> {
    let project = state.project(&project_id)?;
    let settings = state.settings.lock().unwrap();
    let installed = state.installed_agents.lock().unwrap();
    let cli = active_agent(settings.agent_kind, &installed)
        .filter(|cli| !cli.questions)
        .cloned()
        .ok_or("当前 Agent 可以直接在问答中使用。")?;
    drop(installed);
    drop(settings);
    let mut command = portable_pty::CommandBuilder::new(cli.path.as_os_str());
    if cli.kind == agent::Kind::DeepSeek {
        command.args(["--profile", "tui"]);
    }
    command.cwd(&project.path);
    command.env("PATH", agent::cli_path(&cli.path));
    open_agent_terminal(state, command, rows, cols, events)
}

fn open_agent_terminal(
    state: State<App>,
    command: portable_pty::CommandBuilder,
    rows: u16,
    cols: u16,
    events: Channel<Value>,
) -> Result<String> {
    let terminal = terminal::Terminal::open_command(command, rows, cols, events)?;
    let id = terminal.id.clone();
    state
        .terminal
        .lock()
        .unwrap()
        .insert(AGENT_LOGIN_TERMINAL.into(), terminal);
    Ok(id)
}
