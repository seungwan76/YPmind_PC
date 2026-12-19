pub mod api;
pub mod gemini;
pub mod pdf_extract;
pub mod save_dialog;
pub mod state;

use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::path::PathBuf;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use tauri::{
    webview::DownloadEvent, AppHandle, Manager, RunEvent, State, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder, WindowEvent,
};
use tokio::sync::oneshot;

use crate::save_dialog::{reveal_file_in_explorer, show_save_file_dialog, FileFilter};
use crate::state::{AppState, APP_VERSION};

static WINDOW_COUNTER: AtomicUsize = AtomicUsize::new(1);

/// Folder that contains the user-facing `YPmind.exe` in production,
/// or the project working directory in `tauri dev`.
fn resolve_data_dir() -> PathBuf {
    #[cfg(not(debug_assertions))]
    {
        if let Ok(exe) = std::env::current_exe() {
            if let Some(parent) = exe.parent() {
                return parent.to_path_buf();
            }
        }
    }
    std::env::current_dir().unwrap_or_else(|_| PathBuf::from("."))
}

/// Persistent WebView2 profile folder under %APPDATA%\YPmind_Profile so
/// WebView2 startup cache & localStorage persist cleanly across launches.
fn resolve_webview_data_dir() -> Option<PathBuf> {
    #[cfg(target_os = "windows")]
    {
        if let Ok(appdata) = std::env::var("APPDATA") {
            let dir = PathBuf::from(appdata).join("YPmind_Profile");
            let _ = std::fs::create_dir_all(&dir);
            return Some(dir);
        }
    }
    None
}

fn build_init_script(api_base: &str) -> String {
    let encoded = serde_json::to_string(api_base).unwrap_or_else(|_| "\"\"".to_string());
    format!("window.__YPMIND_API_BASE__ = {encoded};")
}

fn is_internal_url(url: &tauri::Url) -> bool {
    let scheme = url.scheme();
    if scheme == "tauri" || scheme == "about" || scheme == "data" || scheme == "blob" {
        return true;
    }
    if let Some(host) = url.host_str() {
        if host == "tauri.localhost" || host == "localhost" || host == "127.0.0.1" {
            return true;
        }
    }
    false
}

fn create_main_window(app: &AppHandle, state: &AppState) -> tauri::Result<WebviewWindow> {
    let idx = WINDOW_COUNTER.fetch_add(1, Ordering::SeqCst);
    let label = if idx == 1 {
        "main".to_string()
    } else {
        format!("main-{idx}")
    };

    let api_base = state.get_api_base_url();
    let app_handle_nav = app.clone();

    let mut builder = WebviewWindowBuilder::new(app, &label, WebviewUrl::App("index.html".into()))
        .title("YPmind - SW")
        .inner_size(1440.0, 900.0)
        .min_inner_size(1024.0, 640.0)
        .decorations(false)
        .maximized(true)
        .visible(true)
        .background_color(tauri::window::Color(241, 245, 249, 255))
        .initialization_script(&build_init_script(&api_base))
        // Required on Windows so WebView2 allows native HTML5 drag-and-drop (onDragOver/onDrop)
        // for external OS files instead of wry replacing the drop handler with SetAllowExternalDrop(false).
        .disable_drag_drop_handler()
        .on_download(|_webview, event| {
            if let DownloadEvent::Requested { destination, .. } = event {
                if let Some(file_name) = destination.file_name().map(|n| n.to_owned()) {
                    #[cfg(target_os = "windows")]
                    {
                        if let Ok(profile) = std::env::var("USERPROFILE") {
                            let downloads = PathBuf::from(profile).join("Downloads");
                            if downloads.is_dir() {
                                *destination = downloads.join(file_name);
                            }
                        }
                    }
                }
            }
            true
        })
        .on_navigation(move |url| {
            if is_internal_url(url) {
                true
            } else {
                let s = url.as_str();
                if s.starts_with("https://") || s.starts_with("http://") {
                    use tauri_plugin_opener::OpenerExt;
                    let _ = app_handle_nav.opener().open_url(s, None::<&str>);
                }
                false
            }
        });

    #[cfg(target_os = "windows")]
    {
        if let Some(profile_dir) = resolve_webview_data_dir() {
            builder = builder.data_directory(profile_dir);
        }
        // Corporate AV/EDR/DRM friendly WebView2 flags to reduce background disk churn
        builder = builder.additional_browser_args(
            "--disable-background-networking --disable-component-update --disable-domain-reliability --disable-breakpad --no-pings --disable-gpu-shader-disk-cache --disk-cache-size=1",
        );
    }

    builder.build()
}

// ---------------------------------------------------------------------------
// Tauri IPC commands
// ---------------------------------------------------------------------------

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct DesktopInfo {
    version: String,
    env_path: String,
    has_api_key: bool,
    api_base_url: String,
}

#[tauri::command]
fn desktop_get_info(state: State<'_, Arc<AppState>>) -> DesktopInfo {
    let key = state.get_api_key();
    DesktopInfo {
        version: APP_VERSION.to_string(),
        env_path: state.env_path().to_string_lossy().into_owned(),
        has_api_key: !key.is_empty(),
        api_base_url: state.get_api_base_url(),
    }
}

#[tauri::command]
fn desktop_new_window(app: AppHandle, state: State<'_, Arc<AppState>>) -> serde_json::Value {
    match create_main_window(&app, &state) {
        Ok(_) => json!({ "ok": true }),
        Err(e) => json!({ "ok": false, "error": e.to_string() }),
    }
}

#[tauri::command]
fn desktop_print(window: WebviewWindow) -> serde_json::Value {
    match window.print() {
        Ok(_) => json!({ "ok": true }),
        Err(e) => json!({ "ok": false, "error": e.to_string() }),
    }
}

#[tauri::command]
fn desktop_set_zoom(window: WebviewWindow, factor: f64) -> serde_json::Value {
    let clamped = factor.clamp(0.5, 2.5);
    match window.set_zoom(clamped) {
        Ok(_) => json!({ "ok": true, "zoom": clamped }),
        Err(e) => json!({ "ok": false, "error": e.to_string() }),
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SaveFileFilterInput {
    name: String,
    extensions: Vec<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SaveFileRequest {
    default_filename: String,
    #[serde(default)]
    title: Option<String>,
    #[serde(default)]
    text_content: Option<String>,
    #[serde(default)]
    data_base64: Option<String>,
    #[serde(default)]
    data_url: Option<String>,
    #[serde(default)]
    filters: Vec<SaveFileFilterInput>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SaveFileResult {
    ok: bool,
    canceled: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    saved_path: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    file_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    error: Option<String>,
}

fn decode_save_payload_bytes(req: &SaveFileRequest) -> Result<Vec<u8>, String> {
    if let Some(ref b64) = req.data_base64 {
        let trimmed = b64.trim();
        return BASE64
            .decode(trimmed)
            .map_err(|e| format!("바이너리 데이터 디코딩 실패: {e}"));
    }
    if let Some(ref url) = req.data_url {
        let trimmed = url.trim();
        if let Some((_, payload)) = trimmed.split_once(";base64,") {
            return BASE64
                .decode(payload.trim())
                .map_err(|e| format!("이미지/데이터 URL 디코딩 실패: {e}"));
        }
        return Err("지원되지 않는 데이터 URL 형식입니다.".to_string());
    }
    if let Some(ref text) = req.text_content {
        return Ok(text.as_bytes().to_vec());
    }
    Err("저장할 파일 데이터가 비어 있습니다.".to_string())
}

#[tauri::command]
async fn desktop_save_file(
    window: WebviewWindow,
    state: State<'_, Arc<AppState>>,
    request: SaveFileRequest,
) -> Result<SaveFileResult, String> {
    let bytes = match decode_save_payload_bytes(&request) {
        Ok(b) => b,
        Err(err) => {
            return Ok(SaveFileResult {
                ok: false,
                canceled: false,
                saved_path: None,
                file_name: None,
                error: Some(err),
            });
        }
    };

    #[cfg(target_os = "windows")]
    let owner_hwnd: isize = window.hwnd().map(|h| h.0 as isize).unwrap_or(0);
    #[cfg(not(target_os = "windows"))]
    let owner_hwnd: isize = {
        let _ = &window;
        0
    };

    let dialog_title = request
        .title
        .clone()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| "파일 저장".to_string());
    let default_filename = request.default_filename.clone();
    let initial_dir = state.get_last_save_dir();
    let filters: Vec<FileFilter> = request
        .filters
        .into_iter()
        .map(|f| FileFilter {
            name: f.name,
            extensions: f.extensions,
        })
        .collect();

    let picked = tokio::task::spawn_blocking(move || {
        show_save_file_dialog(
            owner_hwnd,
            &dialog_title,
            &default_filename,
            initial_dir.as_ref(),
            &filters,
        )
    })
    .await
    .map_err(|e| format!("저장 대화상자 실행 오류: {e}"))?;

    let target_path = match picked {
        Ok(Some(path)) => path,
        Ok(None) => {
            return Ok(SaveFileResult {
                ok: false,
                canceled: true,
                saved_path: None,
                file_name: None,
                error: None,
            });
        }
        Err(err) => {
            return Ok(SaveFileResult {
                ok: false,
                canceled: false,
                saved_path: None,
                file_name: None,
                error: Some(err),
            });
        }
    };

    if let Some(parent) = target_path.parent() {
        if !parent.as_os_str().is_empty() {
            if let Err(e) = tokio::fs::create_dir_all(parent).await {
                return Ok(SaveFileResult {
                    ok: false,
                    canceled: false,
                    saved_path: None,
                    file_name: None,
                    error: Some(format!("저장 폴더를 생성할 수 없습니다: {e}")),
                });
            }
            state.set_last_save_dir(parent.to_path_buf());
        }
    }

    if let Err(e) = tokio::fs::write(&target_path, &bytes).await {
        return Ok(SaveFileResult {
            ok: false,
            canceled: false,
            saved_path: None,
            file_name: None,
            error: Some(format!("파일 저장에 실패했습니다: {e}")),
        });
    }

    let file_name = target_path
        .file_name()
        .map(|n| n.to_string_lossy().into_owned());
    Ok(SaveFileResult {
        ok: true,
        canceled: false,
        saved_path: Some(target_path.to_string_lossy().into_owned()),
        file_name,
        error: None,
    })
}

#[tauri::command]
fn desktop_reveal_file(path: String) -> serde_json::Value {
    let target = PathBuf::from(&path);
    if !target.exists() {
        return json!({ "ok": false, "error": "파일을 찾을 수 없습니다." });
    }
    match reveal_file_in_explorer(&target) {
        Ok(_) => json!({ "ok": true }),
        Err(e) => json!({ "ok": false, "error": e }),
    }
}

#[tauri::command]
fn desktop_flush_mindmap(state: State<'_, Arc<AppState>>) -> serde_json::Value {
    state.flush_mindmap_sync();
    json!({ "ok": true })
}

#[tauri::command]
fn open_external_url(app: AppHandle, url: String) -> serde_json::Value {
    if url.starts_with("https://") || url.starts_with("http://") {
        use tauri_plugin_opener::OpenerExt;
        match app.opener().open_url(&url, None::<&str>) {
            Ok(_) => json!({ "ok": true }),
            Err(e) => json!({ "ok": false, "error": e.to_string() }),
        }
    } else {
        json!({ "ok": false, "error": "Only http/https URLs are allowed" })
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ChangeApiKeyResult {
    changed: bool,
    has_api_key: bool,
}

#[tauri::command]
async fn open_api_key_dialog(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    mode: Option<String>,
) -> Result<ChangeApiKeyResult, String> {
    if let Some(existing) = app.get_webview_window("key-dialog") {
        let _ = existing.set_focus();
        let has_key = !state.get_api_key().is_empty();
        return Ok(ChangeApiKeyResult {
            changed: false,
            has_api_key: has_key,
        });
    }

    let dialog_mode = match mode.as_deref() {
        Some("pdf") => "pdf",
        Some("startup") => "startup",
        _ => "change",
    };
    let current_has_key = if !state.get_api_key().is_empty() {
        "1"
    } else {
        "0"
    };
    let env_path_str = state.env_path().to_string_lossy().into_owned();
    let encoded_env: String =
        percent_encoding::utf8_percent_encode(&env_path_str, percent_encoding::NON_ALPHANUMERIC)
            .to_string();

    let url_path = format!(
        "key-dialog.html?mode={dialog_mode}&envPath={encoded_env}&hasKey={current_has_key}"
    );

    let (tx, rx) = oneshot::channel::<Option<String>>();
    {
        let mut guard = state.key_dialog_waiter.lock().unwrap();
        if let Some(old_tx) = guard.take() {
            let _ = old_tx.send(None);
        }
        *guard = Some(tx);
    }

    let api_base = state.get_api_base_url();
    let mut builder = WebviewWindowBuilder::new(&app, "key-dialog", WebviewUrl::App(url_path.into()))
        .title("YPmind - API Key 설정")
        .inner_size(500.0, 560.0)
        .resizable(false)
        .maximizable(false)
        .minimizable(dialog_mode == "startup")
        .decorations(false)
        .center()
        .always_on_top(true)
        .visible(true)
        .background_color(tauri::window::Color(11, 17, 32, 255))
        .initialization_script(&build_init_script(&api_base));

    #[cfg(target_os = "windows")]
    {
        if let Some(profile_dir) = resolve_webview_data_dir() {
            builder = builder.data_directory(profile_dir);
        }
    }

    if let Err(e) = builder.build() {
        let mut guard = state.key_dialog_waiter.lock().unwrap();
        guard.take();
        return Err(e.to_string());
    }

    let result_key = rx.await.ok().flatten();
    let effective_has_key = !state.get_api_key().is_empty();
    Ok(ChangeApiKeyResult {
        changed: result_key.is_some(),
        has_api_key: effective_has_key,
    })
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SubmitKeyResult {
    ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    error: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    saved_to: Option<String>,
}

#[tauri::command]
async fn key_dialog_submit(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    key: String,
) -> Result<SubmitKeyResult, String> {
    let trimmed = key.trim().trim_matches(|c| c == '"' || c == '\'').to_string();
    if trimmed.is_empty() {
        return Ok(SubmitKeyResult {
            ok: false,
            error: Some("API Key를 입력해주세요.".to_string()),
            saved_to: None,
        });
    }

    if let Some(err) = gemini::validate_api_key(&state.http_client, &trimmed).await {
        return Ok(SubmitKeyResult {
            ok: false,
            error: Some(err),
            saved_to: None,
        });
    }

    let saved_path = match state.set_api_key(&trimmed) {
        Ok(p) => p.to_string_lossy().into_owned(),
        Err(_) => state.env_path().to_string_lossy().into_owned(),
    };

    let state_clone = Arc::clone(&state);
    let app_clone = app.clone();
    let key_clone = trimmed.clone();
    tokio::spawn(async move {
        tokio::time::sleep(std::time::Duration::from_millis(350)).await;
        if let Ok(mut guard) = state_clone.key_dialog_waiter.lock() {
            if let Some(tx) = guard.take() {
                let _ = tx.send(Some(key_clone));
            }
        }
        if let Some(win) = app_clone.get_webview_window("key-dialog") {
            let _ = win.close();
        }
    });

    Ok(SubmitKeyResult {
        ok: true,
        error: None,
        saved_to: Some(saved_path),
    })
}

#[tauri::command]
fn key_dialog_cancel(app: AppHandle, state: State<'_, Arc<AppState>>) {
    if let Ok(mut guard) = state.key_dialog_waiter.lock() {
        if let Some(tx) = guard.take() {
            let _ = tx.send(None);
        }
    }
    if let Some(win) = app.get_webview_window("key-dialog") {
        let _ = win.close();
    }
}

// ---------------------------------------------------------------------------
// Entrypoint
// ---------------------------------------------------------------------------

pub fn run() {
    let data_dir = resolve_data_dir();
    let app_state = AppState::new(data_dir, 30_000);

    // Pre-hydrate last mindmap on a background thread so UI startup is non-blocking
    {
        let bg_state = Arc::clone(&app_state);
        std::thread::spawn(move || {
            bg_state.hydrate_mindmap_from_disk_once();
        });
    }

    // Bind local Axum API server on an ephemeral localhost port synchronously before window creation
    let std_listener = std::net::TcpListener::bind("127.0.0.1:0")
        .expect("failed to bind local API server port");
    std_listener
        .set_nonblocking(true)
        .expect("failed to set nonblocking listener");
    let local_addr = std_listener
        .local_addr()
        .expect("failed to get local API server address");
    let api_base = format!("http://127.0.0.1:{}", local_addr.port());
    app_state.set_api_base_url(api_base);

    let router = api::build_router(Arc::clone(&app_state));
    let state_for_exit = Arc::clone(&app_state);
    let state_for_setup = Arc::clone(&app_state);

    let app = tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            let state = app.state::<Arc<AppState>>();
            let _ = create_main_window(app, &state);
        }))
        .manage(app_state)
        .invoke_handler(tauri::generate_handler![
            desktop_get_info,
            desktop_new_window,
            desktop_print,
            desktop_set_zoom,
            desktop_save_file,
            desktop_reveal_file,
            desktop_flush_mindmap,
            open_external_url,
            open_api_key_dialog,
            key_dialog_submit,
            key_dialog_cancel,
        ])
        .on_window_event(|window, event| match event {
            WindowEvent::CloseRequested { .. } => {
                let state = window.state::<Arc<AppState>>();
                if window.label() == "key-dialog" {
                    if let Ok(mut guard) = state.key_dialog_waiter.lock() {
                        if let Some(tx) = guard.take() {
                            let _ = tx.send(None);
                        }
                    }
                } else {
                    state.flush_mindmap_sync();
                }
            }
            WindowEvent::Destroyed => {
                if window.label() == "key-dialog" {
                    let state = window.state::<Arc<AppState>>();
                    if let Ok(mut guard) = state.key_dialog_waiter.lock() {
                        if let Some(tx) = guard.take() {
                            let _ = tx.send(None);
                        }
                    };
                }
            }
            _ => {}
        })
        .setup(move |app| {
            // Spawn the embedded Axum API server on Tauri's async runtime
            tauri::async_runtime::spawn(async move {
                if let Ok(listener) = tokio::net::TcpListener::from_std(std_listener) {
                    let _ = axum::serve(listener, router).await;
                }
            });

            create_main_window(app.handle(), &state_for_setup)?;
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building YPmind Tauri application");

    app.run(move |_app_handle, event| {
        if matches!(event, RunEvent::Exit | RunEvent::ExitRequested { .. }) {
            state_for_exit.flush_mindmap_sync();
        }
    });
}
