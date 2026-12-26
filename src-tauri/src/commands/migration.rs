use std::path::Path;

/// Detects whether a legacy SharkReader 3.x Electron profile exists in
/// `%APPDATA%/SharkReader` so Tauri v4.0 can guide users through a seamless
/// backup import into WebView2 storage.
#[tauri::command]
pub fn check_electron_migration() -> serde_json::Value {
    #[cfg(target_os = "windows")]
    {
        if let Ok(appdata) = std::env::var("APPDATA") {
            let legacy_dir = Path::new(&appdata).join("SharkReader");
            let has_idb = legacy_dir.join("IndexedDB").exists();
            if legacy_dir.exists() && has_idb {
                return serde_json::json!({
                    "hasLegacyElectronData": true,
                    "legacyPath": legacy_dir.to_string_lossy().to_string()
                });
            }
        }
    }
    serde_json::json!({
        "hasLegacyElectronData": false,
        "legacyPath": null
    })
}
