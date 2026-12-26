mod commands;

use commands::books::AppBridgeState;
use std::sync::Mutex;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::{Emitter, Manager};

pub fn extract_book_arg(args: &[String]) -> Option<String> {
    args.iter().skip(1).find(|a| {
        let low = a.to_lowercase();
        low.ends_with(".epub")
            || low.ends_with(".pdf")
            || low.ends_with(".mobi")
            || low.ends_with(".azw3")
            || low.ends_with(".azw")
            || low.ends_with(".fb2")
            || low.ends_with(".cbz")
            || low.ends_with(".cbr")
    }).cloned()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let initial_file = extract_book_arg(&std::env::args().collect::<Vec<_>>());
    let state = AppBridgeState {
        renderer_ready: Mutex::new(false),
        pending_open_files: Mutex::new(initial_file.into_iter().collect()),
        cancelled_sessions: Mutex::new(std::collections::HashSet::new()),
    };

    tauri::Builder::default()
        .manage(state)
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
            if let Some(file_path) = extract_book_arg(&argv) {
                let state = app.state::<AppBridgeState>();
                let ready = *state.renderer_ready.lock().unwrap();
                if ready {
                    let _ = app.emit("open-file", file_path);
                } else {
                    state.pending_open_files.lock().unwrap().push(file_path);
                }
            }
        }))
        .setup(|app| {
            let show_i = MenuItem::with_id(app, "show", "Abrir SharkReader", true, None::<&str>)?;
            let cont_i = MenuItem::with_id(app, "continue", "Continuar leyendo", true, None::<&str>)?;
            let quit_i = MenuItem::with_id(app, "quit", "Salir", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&show_i, &cont_i, &quit_i])?;

            let mut tray = TrayIconBuilder::with_id("main-tray")
                .menu(&menu)
                .tooltip("SharkReader")
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "show" => {
                        if let Some(w) = app.get_webview_window("main") {
                            let _ = w.show();
                            let _ = w.unminimize();
                            let _ = w.set_focus();
                        }
                    }
                    "continue" => {
                        if let Some(w) = app.get_webview_window("main") {
                            let _ = w.show();
                            let _ = w.unminimize();
                            let _ = w.set_focus();
                        }
                        let _ = app.emit("tray-continue-reading", ());
                    }
                    "quit" => app.exit(0),
                    _ => {}
                });
            if let Some(icon) = app.default_window_icon().cloned() {
                tray = tray.icon(icon);
            }
            let _ = tray.build(app)?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::books::app_version,
            commands::books::renderer_ready,
            commands::books::pick_book_files,
            commands::books::pick_book_folder,
            commands::books::read_book_file,
            commands::books::start_folder_import,
            commands::books::start_folder_import_path,
            commands::books::cancel_folder_import,
            commands::sync::pick_folder,
            commands::sync::write_sync_file,
            commands::sync::read_sync_file,
            commands::sync::fetch_openlibrary,
            commands::sync::fetch_external_catalog,
            commands::sync::download_external_book,
            commands::sync::webdav_test_connection,
            commands::sync::webdav_write_sync_file,
            commands::sync::webdav_read_sync_file,
            commands::sync::lan_sync_info,
            commands::sync::lan_sync_set,
            commands::sync::lan_sync_new_key,
            commands::sync::lan_sync_respond,
            commands::library::library_pick_folder,
            commands::library::library_find_calibre,
            commands::library::library_scan,
            commands::library::library_details,
            commands::library::library_read,
            commands::library::library_add,
            commands::library::library_show_file,
            commands::library::comic_cbr_to_cbz,
            commands::library::register_file_associations,
            commands::library::remove_file_associations,
            commands::library::update_tray_info,
            commands::library::check_for_updates,
            commands::library::quit_and_install_update,
            commands::library::update_get_status,
            commands::library::update_open_page,
            commands::ocr::pdf_ocr_page,
            commands::tts::tts_synthesize,
            commands::migration::check_electron_migration,
        ])
        .run(tauri::generate_context!())
        .expect("error while running SharkReader Tauri application");
}
