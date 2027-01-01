mod cleanup;
mod environment;
mod sessions;

use sessions::{CreateSessionRequest, SessionManager};
use tauri::{AppHandle, Manager, RunEvent, State};

#[tauri::command]
async fn create_session(app: AppHandle, request: CreateSessionRequest) -> Result<(), String> {
    let manager = app.state::<SessionManager>().inner().clone();
    tauri::async_runtime::spawn_blocking(move || manager.create_session(&app, request))
        .await
        .map_err(|error| format!("Internal error: {error}"))?
}

#[tauri::command]
fn write_to_session(
    state: State<'_, SessionManager>,
    id: String,
    data: String,
) -> Result<(), String> {
    state.write(&id, data.as_bytes())
}

#[tauri::command]
fn resize_session(
    state: State<'_, SessionManager>,
    id: String,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    state.resize(&id, cols, rows)
}

#[tauri::command]
async fn close_session(app: AppHandle, id: String) -> Result<(), String> {
    let manager = app.state::<SessionManager>().inner().clone();
    tauri::async_runtime::spawn_blocking(move || manager.close_session(&id))
        .await
        .map_err(|error| format!("Internal error: {error}"))?
}

#[tauri::command]
async fn close_all_sessions(app: AppHandle) -> Result<(), String> {
    let manager = app.state::<SessionManager>().inner().clone();
    tauri::async_runtime::spawn_blocking(move || manager.close_all_sessions())
        .await
        .map_err(|error| format!("Internal error: {error}"))
}

#[tauri::command]
async fn list_containers() -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(environment::list_active_containers)
        .await
        .map_err(|error| format!("Internal error: {error}"))?
}

#[tauri::command]
async fn get_session_activity(app: AppHandle, id: String) -> Result<Option<String>, String> {
    let manager = app.state::<SessionManager>().inner().clone();
    tauri::async_runtime::spawn_blocking(move || manager.session_activity(&id))
        .await
        .map_err(|error| format!("Internal error: {error}"))?
}

pub fn run() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_clipboard_manager::init())
        .manage(SessionManager::new())
        .invoke_handler(tauri::generate_handler![
            create_session,
            write_to_session,
            resize_session,
            close_session,
            close_all_sessions,
            list_containers,
            get_session_activity
        ])
        .build(tauri::generate_context!())
        .expect("failed to build Hermes Terminal");

    app.run(|app_handle, event| {
        if let RunEvent::Exit = event {
            // Safety net for exits that did not go through the frontend
            // confirmation flow (for example an externally destroyed window).
            let manager = app_handle.state::<SessionManager>();
            manager.close_all_sessions();
        }
    });
}
