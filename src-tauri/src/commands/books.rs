use base64::Engine;
use serde::Serialize;
use std::collections::HashSet;
use std::path::Path;
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_dialog::DialogExt;
use walkdir::WalkDir;

pub struct AppBridgeState {
    pub renderer_ready: Mutex<bool>,
    pub pending_open_files: Mutex<Vec<String>>,
    pub cancelled_sessions: Mutex<HashSet<String>>,
}

const BOOK_EXTS: &[&str] = &[
    "epub", "pdf", "mobi", "azw3", "azw", "prc", "fb2", "txt", "md", "markdown", "docx", "cbz",
    "cbr",
];

pub fn is_book_path(p: &Path) -> bool {
    p.extension()
        .and_then(|e| e.to_str())
        .map(|e| BOOK_EXTS.contains(&e.to_lowercase().as_str()))
        .unwrap_or(false)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BookPayload {
    pub name: String,
    pub path: String,
    #[serde(rename = "type")]
    pub mime_type: String,
    pub last_modified: u64,
    pub data_base64: String,
    pub meta: Option<serde_json::Value>,
}

pub fn build_book_payload(file_path: &str) -> Result<BookPayload, String> {
    let path = Path::new(file_path);
    let metadata = std::fs::metadata(path).map_err(|e| format!("Archivo no encontrado: {e}"))?;
    if metadata.len() == 0 {
        return Err(format!("Archivo vacío: {file_path}"));
    }
    let bytes = std::fs::read(path).map_err(|e| format!("Error leyendo libro: {e}"))?;
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_lowercase();
    let mime_type = if ext == "pdf" {
        "application/pdf".to_string()
    } else {
        "application/epub+zip".to_string()
    };
    let last_modified = metadata
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);
    let name = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("libro")
        .to_string();

    Ok(BookPayload {
        name,
        path: file_path.to_string(),
        mime_type,
        last_modified,
        data_base64: base64::engine::general_purpose::STANDARD.encode(&bytes),
        meta: None,
    })
}

#[tauri::command]
pub fn app_version(app: AppHandle) -> String {
    app.package_info().version.to_string()
}

#[tauri::command]
pub fn renderer_ready(app: AppHandle, state: State<AppBridgeState>) -> serde_json::Value {
    *state.renderer_ready.lock().unwrap() = true;
    let pending: Vec<String> = state.pending_open_files.lock().unwrap().drain(..).collect();
    for file_path in pending {
        let _ = app.emit("open-file", file_path);
    }
    serde_json::json!({ "ok": true })
}

#[tauri::command]
pub async fn read_book_file(file_path: String) -> Result<BookPayload, String> {
    tokio::task::spawn_blocking(move || build_book_payload(&file_path))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn pick_book_files(app: AppHandle) -> Result<Vec<BookPayload>, String> {
    let picked = app
        .dialog()
        .file()
        .add_filter("Libros y cómics", BOOK_EXTS)
        .blocking_pick_files();
    let Some(paths) = picked else {
        return Ok(vec![]);
    };
    tokio::task::spawn_blocking(move || {
        let mut results = Vec::new();
        for fp in paths {
            if let Some(p) = fp.as_path() {
                if is_book_path(p) {
                    if let Ok(payload) = build_book_payload(&p.to_string_lossy()) {
                        results.push(payload);
                    }
                }
            }
        }
        results
    })
    .await
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn pick_book_folder(app: AppHandle) -> Result<Option<String>, String> {
    let folder = app.dialog().file().blocking_pick_folder();
    Ok(folder.and_then(|f| f.as_path().map(|p| p.to_string_lossy().to_string())))
}

#[tauri::command]
pub async fn start_folder_import(app: AppHandle) -> Result<serde_json::Value, String> {
    let folder = app.dialog().file().blocking_pick_folder();
    let Some(folder_path) = folder.and_then(|f| f.as_path().map(|p| p.to_string_lossy().to_string())) else {
        return Ok(serde_json::json!({ "cancelled": true }));
    };
    start_folder_import_path(app, folder_path).await
}

fn build_book_stub(file_path: &Path) -> serde_json::Value {
    let ext = file_path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_lowercase();
    let mime_type = if ext == "pdf" {
        "application/pdf"
    } else {
        "application/epub+zip"
    };
    let last_modified = std::fs::metadata(file_path)
        .ok()
        .and_then(|m| m.modified().ok())
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);
    let name = file_path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("libro")
        .to_string();

    serde_json::json!({
        "name": name,
        "path": file_path.to_string_lossy().to_string(),
        "type": mime_type,
        "lastModified": last_modified
    })
}

#[tauri::command]
pub async fn start_folder_import_path(
    app: AppHandle,
    folder_path: String,
) -> Result<serde_json::Value, String> {
    let session_id = format!(
        "import-{}",
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis())
            .unwrap_or(0)
    );
    let folder_name = Path::new(&folder_path)
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("Carpeta")
        .to_string();

    let sid = session_id.clone();
    let root = folder_path.clone();
    let app_clone = app.clone();

    tokio::task::spawn_blocking(move || {
        // Yield briefly so the JS `await startFolderImport()` resolves and sets
        // `activeFolderImportIdRef.current = sessionId` before events start arriving.
        std::thread::sleep(std::time::Duration::from_millis(80));

        let is_cancelled = || -> bool {
            let state = app_clone.state::<AppBridgeState>();
            let cancelled = state.cancelled_sessions.lock().unwrap().contains(&sid);
            cancelled
        };

        let mut files = Vec::new();
        for entry in WalkDir::new(&root).into_iter().filter_map(|e| e.ok()) {
            if is_cancelled() {
                break;
            }
            if entry.file_type().is_file() && is_book_path(entry.path()) {
                files.push(entry.path().to_path_buf());
                if files.len() % 25 == 0 {
                    let _ = app_clone.emit(
                        "folder-import-progress",
                        serde_json::json!({
                            "sessionId": sid,
                            "phase": "scanning",
                            "discovered": files.len(),
                            "total": 0
                        }),
                    );
                }
            }
        }

        if is_cancelled() {
            let _ = app_clone.emit(
                "folder-import-done",
                serde_json::json!({ "sessionId": sid, "total": files.len(), "imported": 0, "cancelled": true }),
            );
            return;
        }

        let total = files.len();
        let _ = app_clone.emit(
            "folder-import-progress",
            serde_json::json!({
                "sessionId": sid,
                "phase": "importing",
                "discovered": total,
                "total": total,
                "imported": 0
            }),
        );

        let mut imported = 0usize;
        for chunk in files.chunks(12) {
            if is_cancelled() {
                let _ = app_clone.emit(
                    "folder-import-done",
                    serde_json::json!({ "sessionId": sid, "total": total, "imported": imported, "cancelled": true }),
                );
                return;
            }
            let batch: Vec<serde_json::Value> = chunk.iter().map(|p| build_book_stub(p)).collect();
            let current_name = chunk
                .last()
                .and_then(|p| p.file_name())
                .and_then(|n| n.to_str())
                .unwrap_or("")
                .to_string();
            imported += batch.len();
            let _ = app_clone.emit(
                "folder-import-batch",
                serde_json::json!({ "sessionId": sid, "batch": batch }),
            );
            let _ = app_clone.emit(
                "folder-import-progress",
                serde_json::json!({
                    "sessionId": sid,
                    "phase": "importing",
                    "discovered": total,
                    "total": total,
                    "imported": imported,
                    "currentName": current_name
                }),
            );
        }

        let _ = app_clone.emit(
            "folder-import-done",
            serde_json::json!({
                "sessionId": sid,
                "total": total,
                "imported": imported,
                "cancelled": false
            }),
        );
    });

    Ok(serde_json::json!({
        "sessionId": session_id,
        "folderPath": folder_path,
        "folderName": folder_name
    }))
}

#[tauri::command]
pub fn cancel_folder_import(state: State<AppBridgeState>, session_id: String) -> serde_json::Value {
    state.cancelled_sessions.lock().unwrap().insert(session_id);
    serde_json::json!({ "ok": true })
}
