use base64::Engine;
use std::path::Path;
use tauri::AppHandle;
use tauri_plugin_dialog::DialogExt;

#[tauri::command]
pub async fn pick_folder(app: AppHandle) -> Result<Option<String>, String> {
    let folder = app.dialog().file().blocking_pick_folder();
    Ok(folder.and_then(|f| f.as_path().map(|p| p.to_string_lossy().to_string())))
}

#[tauri::command]
pub async fn write_sync_file(folder: String, content: String) -> Result<serde_json::Value, String> {
    let target = Path::new(&folder).join("sharkreader-sync.json");
    tokio::fs::write(&target, content)
        .await
        .map_err(|e| format!("No se pudo escribir archivo de sync: {e}"))?;
    Ok(serde_json::json!({ "ok": true }))
}

#[tauri::command]
pub async fn read_sync_file(folder: String) -> Result<serde_json::Value, String> {
    let target = Path::new(&folder).join("sharkreader-sync.json");
    match tokio::fs::read_to_string(&target).await {
        Ok(content) => Ok(serde_json::json!({ "ok": true, "content": content })),
        Err(_) => Ok(serde_json::json!({ "ok": false, "content": null })),
    }
}

#[tauri::command]
pub async fn fetch_openlibrary(query: String) -> Result<serde_json::Value, String> {
    let client = reqwest::Client::builder()
        .user_agent("SharkReader/4.0")
        .build()
        .map_err(|e| e.to_string())?;
    let resp = client
        .get("https://openlibrary.org/search.json")
        .query(&[("q", query.as_str()), ("limit", "5")])
        .send()
        .await
        .map_err(|e| e.to_string())?;
    let json: serde_json::Value = resp.json().await.map_err(|e| e.to_string())?;
    Ok(json)
}

#[tauri::command]
pub async fn fetch_external_catalog(
    source_url: String,
    _options: Option<serde_json::Value>,
) -> Result<serde_json::Value, String> {
    let client = reqwest::Client::builder()
        .user_agent("SharkReader/4.0")
        .build()
        .map_err(|e| e.to_string())?;
    let resp = client.get(&source_url).send().await.map_err(|e| e.to_string())?;
    let content_type = resp
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_string();
    let final_url = resp.url().to_string();
    let text = resp.text().await.map_err(|e| e.to_string())?;
    Ok(serde_json::json!({
        "ok": true,
        "text": text,
        "contentType": content_type,
        "finalUrl": final_url
    }))
}

#[tauri::command]
pub async fn download_external_book(
    download_url: String,
    fallback_name: Option<String>,
    _options: Option<serde_json::Value>,
) -> Result<serde_json::Value, String> {
    let client = reqwest::Client::builder()
        .user_agent("SharkReader/4.0")
        .build()
        .map_err(|e| e.to_string())?;
    let resp = client.get(&download_url).send().await.map_err(|e| e.to_string())?;
    let bytes = resp.bytes().await.map_err(|e| e.to_string())?;
    let name = fallback_name.unwrap_or_else(|| "libro.epub".to_string());
    Ok(serde_json::json!({
        "ok": true,
        "name": name,
        "dataBase64": base64::engine::general_purpose::STANDARD.encode(&bytes)
    }))
}

// ── Paso 2.2 placeholders (WebDAV & LAN Sync) ──

#[tauri::command]
pub async fn webdav_test_connection(_config: serde_json::Value) -> Result<serde_json::Value, String> {
    Ok(serde_json::json!({ "ok": false, "error": "WebDAV nativo en Tauri v4 pendiente del paso 2.2" }))
}

#[tauri::command]
pub async fn webdav_write_sync_file(
    _config: serde_json::Value,
    _content: String,
) -> Result<serde_json::Value, String> {
    Ok(serde_json::json!({ "ok": false, "error": "WebDAV nativo en Tauri v4 pendiente del paso 2.2" }))
}

#[tauri::command]
pub async fn webdav_read_sync_file(_config: serde_json::Value) -> Result<serde_json::Value, String> {
    Ok(serde_json::json!({ "ok": false, "error": "WebDAV nativo en Tauri v4 pendiente del paso 2.2" }))
}

#[tauri::command]
pub fn lan_sync_info() -> serde_json::Value {
    serde_json::json!({ "activo": false, "puerto": 0, "ips": [], "clave": "" })
}

#[tauri::command]
pub fn lan_sync_set(_activo: bool) -> serde_json::Value {
    serde_json::json!({ "ok": false, "error": "LAN Sync aplazado para fase móvil" })
}

#[tauri::command]
pub fn lan_sync_new_key() -> serde_json::Value {
    serde_json::json!({ "ok": false })
}

#[tauri::command]
pub fn lan_sync_respond(_id: String, _resultado: serde_json::Value) -> serde_json::Value {
    serde_json::json!({ "ok": false })
}
