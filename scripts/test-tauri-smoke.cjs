const { chromium } = require('@playwright/test');
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

async function waitForCdp(url, timeoutMs = 15000) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
        try {
            const res = await fetch(`${url}/json/version`);
            if (res.ok) return true;
        } catch (_) {}
        await new Promise(r => setTimeout(r, 300));
    }
    throw new Error('Timed out waiting for WebView2 CDP port');
}

(async () => {
    const exe = path.resolve(__dirname, '..', 'src-tauri', 'target', 'release', 'sharkreader.exe');
    if (!fs.existsSync(exe)) {
        throw new Error(`Tauri executable not found at ${exe}`);
    }
    const tmpWebview = fs.mkdtempSync(path.join(os.tmpdir(), 'sharkreader-tauri-smoke-'));
    const port = 9223;
    const child = spawn(exe, [], {
        env: {
            ...process.env,
            WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}`,
            WEBVIEW2_USER_DATA_FOLDER: tmpWebview,
        },
        stdio: 'ignore',
    });

    const pageErrors = [];
    try {
        await waitForCdp(`http://127.0.0.1:${port}`);
        const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
        const page = browser.contexts()[0].pages()[0];
        page.on('pageerror', err => pageErrors.push(err.message));

        await page.waitForSelector('#root', { timeout: 10000 });
        const result = await page.evaluate(async () => {
            const hasTauri = Boolean(window.__TAURI__?.core?.invoke);
            const version = hasTauri ? await window.__TAURI__.core.invoke('app_version') : null;
            const migration = hasTauri ? await window.__TAURI__.core.invoke('check_electron_migration') : null;
            const tts = hasTauri
                ? await window.__TAURI__.core.invoke('tts_synthesize', {
                      payload: { text: 'Hola mundo desde SharkReader', voice: 'es-MX-DaliaNeural', rate: '+0%' },
                  })
                : null;
            return {
                hasTauri,
                version,
                migration,
                ttsAudioBytes: tts?.audioBase64 ? Math.floor((tts.audioBase64.length * 3) / 4) : 0,
                ttsWords: Array.isArray(tts?.words) ? tts.words.length : 0,
                rootChildren: document.getElementById('root')?.childElementCount || 0,
                title: document.title,
            };
        });

        console.log('TAURI SMOKE RESULT:', JSON.stringify(result, null, 2));
        console.log('PAGE ERRORS:', pageErrors);

        if (!result.hasTauri) throw new Error('window.__TAURI__ not present');
        if (result.version !== '4.0.0-alpha.1') throw new Error(`Unexpected version: ${result.version}`);
        if (result.rootChildren === 0) throw new Error('#root did not mount');
        if (result.ttsAudioBytes < 1000) throw new Error(`Edge Neural TTS failed: audioBytes=${result.ttsAudioBytes}`);
        if (pageErrors.length > 0) throw new Error(`Page errors: ${pageErrors.join('; ')}`);

        await browser.close();
        console.log('TAURI SMOKE TEST PASSED!');
    } finally {
        try { child.kill(); } catch (_) {}
        await new Promise(r => setTimeout(r, 800));
        try { fs.rmSync(tmpWebview, { recursive: true, force: true }); } catch (_) {}
    }
})().catch(err => {
    console.error('TAURI SMOKE FAILED:', err);
    process.exit(1);
});
