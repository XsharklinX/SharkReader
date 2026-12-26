use super::books::{build_book_payload, is_book_path};
use std::path::Path;
use std::time::UNIX_EPOCH;
use tauri::AppHandle;
use tauri_plugin_dialog::DialogExt;
use walkdir::WalkDir;

#[tauri::command]
pub async fn library_pick_folder(app: AppHandle) -> Result<Option<String>, String> {
    let folder = app.dialog().file().blocking_pick_folder();
    Ok(folder.and_then(|f| f.as_path().map(|p| p.to_string_lossy().to_string())))
}

#[tauri::command]
pub fn library_find_calibre() -> Vec<String> {
    let mut found = Vec::new();
    if let Ok(profile) = std::env::var("USERPROFILE") {
        for candidate in ["Calibre Library", "Biblioteca de Calibre"] {
            let p = Path::new(&profile).join(candidate);
            if p.join("metadata.db").exists() {
                found.push(p.to_string_lossy().to_string());
            }
        }
    }
    found
}

#[tauri::command]
pub async fn library_scan(root: String) -> Result<serde_json::Value, String> {
    tokio::task::spawn_blocking(move || {
        let mut entries = Vec::new();
        for entry in WalkDir::new(&root).into_iter().filter_map(|e| e.ok()) {
            if entry.file_type().is_file() && is_book_path(entry.path()) {
                let meta = entry.metadata().ok();
                let size = meta.as_ref().map(|m| m.len()).unwrap_or(0);
                let mtime = meta
                    .and_then(|m| m.modified().ok())
                    .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                    .map(|d| d.as_millis() as u64)
                    .unwrap_or(0);
                entries.push(serde_json::json!({
                    "path": entry.path().to_string_lossy().to_string(),
                    "name": entry.file_name().to_string_lossy().to_string(),
                    "size": size,
                    "mtime": mtime,
                }));
            }
        }
        serde_json::json!({ "ok": true, "entries": entries })
    })
    .await
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn library_details(
    _root: String,
    entries: Vec<serde_json::Value>,
) -> Result<Vec<serde_json::Value>, String> {
    Ok(entries)
}

#[tauri::command]
pub async fn library_read(file_path: String) -> Result<serde_json::Value, String> {
    let payload = tokio::task::spawn_blocking(move || build_book_payload(&file_path))
        .await
        .map_err(|e| e.to_string())??;
    Ok(serde_json::to_value(payload).map_err(|e| e.to_string())?)
}

#[tauri::command]
pub async fn library_add(
    root: String,
    name: String,
    bytes: Vec<u8>,
) -> Result<serde_json::Value, String> {
    let target = Path::new(&root).join(&name);
    tokio::fs::write(&target, bytes)
        .await
        .map_err(|e| format!("No se pudo guardar libro en carpeta: {e}"))?;
    Ok(serde_json::json!({ "ok": true, "path": target.to_string_lossy().to_string() }))
}

#[tauri::command]
pub fn library_show_file(file_path: String) -> Result<serde_json::Value, String> {
    #[cfg(target_os = "windows")]
    {
        let _ = std::process::Command::new("explorer")
            .args(["/select,", &file_path])
            .spawn();
    }
    Ok(serde_json::json!({ "ok": true }))
}

// ── Paso 2.2 placeholders (TTS neuronal, OCR, CBR, Updater, File Assoc, Tray) ──

#[tauri::command]
pub async fn tts_synthesize(_payload: serde_json::Value) -> Result<Option<serde_json::Value>, String> {
    Ok(None)
}

#[tauri::command]
pub async fn pdf_ocr_page(_payload: serde_json::Value) -> Result<serde_json::Value, String> {
    Ok(serde_json::json!({ "ok": false, "error": "OCR nativo en Tauri v4 pendiente del paso 2.2" }))
}

#[tauri::command]
pub async fn comic_cbr_to_cbz(_bytes: Vec<u8>) -> Result<serde_json::Value, String> {
    Ok(serde_json::json!({ "ok": false, "error": "CBR nativo en Tauri v4 pendiente del paso 2.2" }))
}

#[tauri::command]
pub fn register_file_associations() -> serde_json::Value {
    serde_json::json!({ "ok": true, "note": "Manejado por el instalador NSIS de Tauri v2" })
}

#[tauri::command]
pub fn remove_file_associations() -> serde_json::Value {
    serde_json::json!({ "ok": true })
}

#[tauri::command]
pub fn update_tray_info(_payload: serde_json::Value) -> serde_json::Value {
    serde_json::json!({ "ok": true })
}

#[tauri::command]
pub async fn check_for_updates() -> serde_json::Value {
    serde_json::json!({ "status": "idle" })
}

#[tauri::command]
pub fn quit_and_install_update() -> serde_json::Value {
    serde_json::json!({ "ok": false })
}

#[tauri::command]
pub fn update_get_status() -> serde_json::Value {
    serde_json::json!({ "status": "idle" })
}

#[tauri::command]
pub fn update_open_page() -> serde_json::Value {
    serde_json::json!({ "ok": true })
}
