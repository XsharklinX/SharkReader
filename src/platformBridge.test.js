import { describe, it, expect, vi, afterEach } from 'vitest';
import { getRuntime, isElectron, isTauri, getPlatformAPI, platformAPI } from './platformBridge';

describe('platformBridge', () => {
    const originalWindow = globalThis.window;

    afterEach(() => {
        if (originalWindow === undefined) {
            delete globalThis.window;
        } else {
            globalThis.window = originalWindow;
        }
    });

    it('detects web runtime when neither Electron nor Tauri is present', () => {
        globalThis.window = {};
        expect(getRuntime()).toBe('web');
        expect(isElectron()).toBe(false);
        expect(isTauri()).toBe(false);
        expect(getPlatformAPI()).toBeNull();
        expect(platformAPI.getAppVersion).toBeUndefined();
    });

    it('delegates to window.electronAPI on Electron', async () => {
        const getAppVersion = vi.fn(async () => '3.6.2');
        globalThis.window = { electronAPI: { getAppVersion } };
        expect(getRuntime()).toBe('electron');
        expect(isElectron()).toBe(true);
        expect(isTauri()).toBe(false);
        await expect(platformAPI.getAppVersion()).resolves.toBe('3.6.2');
        expect(getAppVersion).toHaveBeenCalledTimes(1);
    });

    it('maps IPC commands and event subscriptions on Tauri v2', async () => {
        const invoke = vi.fn(async (cmd, args) => ({ cmd, args }));
        const unlisten = vi.fn();
        let capturedCallback = null;
        const listen = vi.fn(async (_event, cb) => {
            capturedCallback = cb;
            return unlisten;
        });
        globalThis.window = {
            __TAURI__: {
                core: { invoke },
                event: { listen },
            },
        };

        expect(getRuntime()).toBe('tauri');
        expect(isTauri()).toBe(true);
        expect(isElectron()).toBe(false);

        const res = await platformAPI.readBookFile('C:\\Books\\demo.epub');
        expect(res).toEqual({ cmd: 'read_book_file', args: { filePath: 'C:\\Books\\demo.epub' } });

        const handler = vi.fn();
        const subId = platformAPI.onOpenFile(handler);
        expect(listen).toHaveBeenCalledWith('open-file', expect.any(Function));
        capturedCallback({ payload: 'C:\\Books\\opened.epub' });
        expect(handler).toHaveBeenCalledWith('C:\\Books\\opened.epub');

        await Promise.resolve();
        expect(platformAPI.offOpenFile(subId)).toBe(true);
        expect(unlisten).toHaveBeenCalledTimes(1);
    });
});
