/**
 * Unified desktop platform bridge for SharkReader.
 *
 * - On Electron: delegates directly to `window.electronAPI` (preload.js).
 * - On Tauri v2: delegates to Tauri's IPC (`invoke`) and event system (`listen`)
 *   using the exact same method signatures as Electron so `src/` stays 100%
 *   runtime-agnostic.
 * - On plain Web / SSR / Node tests without mocks: returns `null` safely.
 */

const tauriSubscriptions = new Map();
let nextTauriSubId = 1;

function getWindow() {
    return typeof window !== 'undefined' ? window : null;
}

export function isTauri() {
    const win = getWindow();
    return Boolean(win && (win.__TAURI_INTERNALS__ || win.__TAURI__));
}

export function isElectron() {
    const win = getWindow();
    return Boolean(win && win.electronAPI && !isTauri());
}

export function getRuntime() {
    if (isTauri()) return 'tauri';
    if (isElectron()) return 'electron';
    return 'web';
}

function getTauriInvoke() {
    const win = getWindow();
    if (!win) return null;
    if (typeof win.__TAURI__?.core?.invoke === 'function') return win.__TAURI__.core.invoke;
    if (typeof win.__TAURI_INTERNALS__?.invoke === 'function') return win.__TAURI_INTERNALS__.invoke;
    return null;
}

function getTauriListen() {
    const win = getWindow();
    if (!win) return null;
    if (typeof win.__TAURI__?.event?.listen === 'function') return win.__TAURI__.event.listen;
    return null;
}

function createTauriAdapter() {
    const invoke = (cmd, args = {}) => {
        const fn = getTauriInvoke();
        if (!fn) return Promise.reject(new Error(`Tauri invoke unavailable for "${cmd}"`));
        return fn(cmd, args);
    };

    const subscribe = (eventName, handler, selectPayload = (payload) => payload) => {
        if (typeof handler !== 'function') return null;
        const listen = getTauriListen();
        const subscriptionId = `tauri:${eventName}:${nextTauriSubId++}`;
        const entry = { cancelled: false, unlisten: null };
        tauriSubscriptions.set(subscriptionId, entry);

        if (listen) {
            Promise.resolve(listen(eventName, (event) => {
                if (!entry.cancelled) handler(selectPayload(event?.payload));
            })).then((unlisten) => {
                if (entry.cancelled) {
                    try { unlisten?.(); } catch (_) {}
                } else {
                    entry.unlisten = unlisten;
                }
            }).catch(() => {});
        }
        return subscriptionId;
    };

    const unsubscribe = (subscriptionId) => {
        const entry = tauriSubscriptions.get(subscriptionId);
        if (!entry) return false;
        entry.cancelled = true;
        try { entry.unlisten?.(); } catch (_) {}
        tauriSubscriptions.delete(subscriptionId);
        return true;
    };

    return {
        getAppVersion: () => invoke('app_version'),
        fetchOpenLibrary: (query) => invoke('fetch_openlibrary', { query }),
        pickBookFiles: () => invoke('pick_book_files'),
        pickBookFolder: () => invoke('pick_book_folder'),
        startFolderImport: () => invoke('start_folder_import'),
        startFolderImportPath: (folderPath) => invoke('start_folder_import_path', { folderPath }),
        cancelFolderImport: (sessionId) => invoke('cancel_folder_import', { sessionId }),
        readBookFile: (filePath) => invoke('read_book_file', { filePath }),
        rendererReady: () => invoke('renderer_ready'),
        fetchExternalCatalog: (sourceUrl, options) => invoke('fetch_external_catalog', { sourceUrl, options }),
        downloadExternalBook: (downloadUrl, fallbackName, options) => invoke('download_external_book', { downloadUrl, fallbackName, options }),
        pickFolder: () => invoke('pick_folder'),
        writeSyncFile: (folder, content) => invoke('write_sync_file', { folder, content }),
        readSyncFile: (folder) => invoke('read_sync_file', { folder }),
        webdavTestConnection: (config) => invoke('webdav_test_connection', { config }),
        webdavWriteSyncFile: (config, content) => invoke('webdav_write_sync_file', { config, content }),
        webdavReadSyncFile: (config) => invoke('webdav_read_sync_file', { config }),
        registerFileAssociations: () => invoke('register_file_associations'),
        removeFileAssociations: () => invoke('remove_file_associations'),
        onOpenFile: (handler) => subscribe('open-file', handler),
        offOpenFile: unsubscribe,
        onFolderImportProgress: (handler) => subscribe('folder-import-progress', handler),
        offFolderImportProgress: unsubscribe,
        onFolderImportBatch: (handler) => subscribe('folder-import-batch', handler),
        offFolderImportBatch: unsubscribe,
        onFolderImportDone: (handler) => subscribe('folder-import-done', handler),
        offFolderImportDone: unsubscribe,
        synthesizeNeuralTts: async (payload) => {
            const res = await invoke('tts_synthesize', { payload });
            if (!res) return null;
            if (typeof res.audioBase64 === 'string' && res.audioBase64.length > 0) {
                const bin = atob(res.audioBase64);
                const bytes = new Uint8Array(bin.length);
                for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
                return { audio: bytes, words: Array.isArray(res.words) ? res.words : [] };
            }
            if (Array.isArray(res.audio)) {
                return { audio: new Uint8Array(res.audio), words: Array.isArray(res.words) ? res.words : [] };
            }
            return res;
        },
        libraryPickFolder: () => invoke('library_pick_folder'),
        libraryFindCalibre: () => invoke('library_find_calibre'),
        libraryScan: (root) => invoke('library_scan', { root }),
        libraryDetails: (root, entries) => invoke('library_details', { root, entries }),
        libraryRead: (filePath) => invoke('library_read', { filePath }),
        libraryAdd: (root, name, bytes) => invoke('library_add', { root, name, bytes }),
        libraryShowFile: (filePath) => invoke('library_show_file', { filePath }),
        cbrToCbz: (bytes) => invoke('comic_cbr_to_cbz', { bytes }),
        ocrPdfPage: (payload) => invoke('pdf_ocr_page', { payload }),
        updateTrayInfo: (payload) => invoke('update_tray_info', { payload }).catch(() => {}),
        onTrayContinueReading: (handler) => subscribe('tray-continue-reading', handler, () => undefined),
        offTrayContinueReading: unsubscribe,
        lanSyncInfo: () => invoke('lan_sync_info'),
        lanSyncSet: (activo) => invoke('lan_sync_set', { activo }),
        lanSyncNewKey: () => invoke('lan_sync_new_key'),
        lanSyncRespond: (id, resultado) => invoke('lan_sync_respond', { id, resultado }),
        onLanSyncRequest: (handler) => subscribe('lan-sync-request', handler),
        offLanSyncRequest: unsubscribe,
        checkForUpdates: () => invoke('check_for_updates'),
        quitAndInstallUpdate: () => invoke('quit_and_install_update'),
        onUpdateStatus: (handler) => subscribe('update-status', handler),
        getUpdateStatus: () => invoke('update_get_status'),
        openUpdatePage: () => invoke('update_open_page'),
        offUpdateStatus: unsubscribe,
        checkElectronMigration: () => invoke('check_electron_migration'),
    };
}

let cachedTauriAdapter = null;

/**
 * Returns the active desktop API object (`window.electronAPI` on Electron,
 * Tauri adapter on Tauri v2, or `null` on plain web).
 */
export function getPlatformAPI() {
    if (isTauri()) {
        if (!cachedTauriAdapter) cachedTauriAdapter = createTauriAdapter();
        return cachedTauriAdapter;
    }
    const win = getWindow();
    if (win?.electronAPI) return win.electronAPI;
    return null;
}

/**
 * Dynamic proxy over `getPlatformAPI()` so modules can import `platformAPI`
 * once and still respect runtime detection and unit test mocks.
 */
export const platformAPI = new Proxy({}, {
    get(_target, prop) {
        const api = getPlatformAPI();
        return api ? api[prop] : undefined;
    },
    has(_target, prop) {
        const api = getPlatformAPI();
        return Boolean(api && prop in api);
    },
});
