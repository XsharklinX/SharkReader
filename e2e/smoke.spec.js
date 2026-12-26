const { test, expect, _electron: electron } = require('@playwright/test');
const fs = require('fs');
const os = require('os');
const path = require('path');
const JSZip = require('jszip');

async function createSampleEpub(destPath) {
    const zip = new JSZip();
    zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' });
    zip.file('META-INF/container.xml', `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`);
    zip.file('OEBPS/content.opf', `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="uid">sharkreader-e2e-book</dc:identifier>
    <dc:title>Libro de Prueba QA</dc:title>
    <dc:creator>SharkReader QA</dc:creator>
    <dc:language>es</dc:language>
  </metadata>
  <manifest>
    <item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
    <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
  </manifest>
  <spine toc="ncx">
    <itemref idref="ch1"/>
  </spine>
</package>`);
    zip.file('OEBPS/toc.ncx', `<?xml version="1.0" encoding="UTF-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
  <head><meta name="dtb:uid" content="sharkreader-e2e-book"/></head>
  <docTitle><text>Libro de Prueba QA</text></docTitle>
  <navMap>
    <navPoint id="nav1" playOrder="1">
      <navLabel><text>Capítulo 1</text></navLabel>
      <content src="ch1.xhtml"/>
    </navPoint>
  </navMap>
</ncx>`);
    zip.file('OEBPS/ch1.xhtml', `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" lang="es">
  <head><title>Capítulo 1</title></head>
  <body>
    <h1>Capítulo 1</h1>
    <p>Este es un párrafo de prueba para validar la apertura y lectura en SharkReader.</p>
  </body>
</html>`);
    const buf = await zip.generateAsync({ type: 'nodebuffer' });
    fs.writeFileSync(destPath, buf);
}

async function launchIsolatedApp(extraArgs = []) {
    const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sharkreader-e2e-'));
    const app = await electron.launch({
        args: [path.resolve(__dirname, '..'), ...extraArgs],
        env: {
            ...process.env,
            SHARKREADER_E2E: '1',
            SHARKREADER_USER_DATA: userDataDir,
            VITE_DEV: '0',
        },
    });
    const page = await app.firstWindow();
    await page.waitForLoadState('domcontentloaded');
    return { app, page, userDataDir };
}

async function completeOnboardingIfShown(page) {
    const tutorialDialog = page.getByRole('dialog', { name: /Tutorial de bienvenida/i });
    if (await tutorialDialog.isVisible({ timeout: 6000 }).catch(() => false)) {
        const epilogueBtn = tutorialDialog.getByRole('button', { name: /Ir a Epílogo/i });
        if (await epilogueBtn.isVisible().catch(() => false)) {
            await epilogueBtn.click();
        }
        const nameInput = tutorialDialog.getByPlaceholder('¿Cómo te llamamos?');
        await expect(nameInput).toBeVisible({ timeout: 5000 });
        await nameInput.fill('QA Reader');
        await tutorialDialog.getByRole('button', { name: /Crear perfil/i }).click();
        const enterBtn = tutorialDialog.getByRole('button', { name: /^Entrar$/i });
        await expect(enterBtn).toBeVisible({ timeout: 5000 });
        await expect(enterBtn).toBeEnabled({ timeout: 5000 });
        await enterBtn.click();
        await expect(tutorialDialog).toBeHidden({ timeout: 5000 });
    }
}

test.describe('SharkReader Desktop QA', () => {
    test('arranca limpio, abre paleta Ctrl+K, abre Configuración y busca WebDAV', async () => {
        const { app, page, userDataDir } = await launchIsolatedApp();
        const pageErrors = [];
        page.on('pageerror', err => pageErrors.push(err.message));

        try {
            await expect(page.locator('#root')).toBeVisible({ timeout: 15000 });
            await completeOnboardingIfShown(page);

            // Abrir paleta de comandos con Ctrl+K y lanzar Configuración desde ahí
            await page.keyboard.press('Control+k');
            const paletteDialog = page.getByRole('dialog', { name: /Paleta de comandos/i });
            await expect(paletteDialog).toBeVisible({ timeout: 5000 });

            await paletteDialog.getByRole('button', { name: /Abrir Configuración/i }).click();

            // Probar el buscador interno de Ajustes
            const searchSettingsInput = page.getByLabel('Buscar en ajustes');
            await expect(searchSettingsInput).toBeVisible({ timeout: 5000 });
            await searchSettingsInput.fill('webdav');

            const webdavResult = page.getByRole('button', { name: /Sync WebDAV/i });
            await expect(webdavResult).toBeVisible({ timeout: 5000 });
            await webdavResult.click();

            await expect(page.getByText('Sync WebDAV', { exact: true })).toBeVisible({ timeout: 5000 });
            await page.getByLabel('Cerrar configuración').click();

            expect(pageErrors).toEqual([]);
        } finally {
            await app.close();
            fs.rmSync(userDataDir, { recursive: true, force: true });
        }
    });

    test('abre un EPUB pasado por argumento (asociación de archivos B1)', async () => {
        const tmpBookDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sharkreader-epub-'));
        const epubPath = path.join(tmpBookDir, 'prueba-qa.epub');
        await createSampleEpub(epubPath);

        const { app, page, userDataDir } = await launchIsolatedApp([epubPath]);
        const pageErrors = [];
        page.on('pageerror', err => pageErrors.push(err.message));

        try {
            await expect(page.locator('#root')).toBeVisible({ timeout: 15000 });
            const tutorialDialog = page.getByRole('dialog', { name: /Tutorial de bienvenida/i });
            if (await tutorialDialog.isVisible({ timeout: 6000 }).catch(() => false)) {
                await tutorialDialog.getByRole('button', { name: /Ver más tarde/i }).click();
                await expect(tutorialDialog).toBeHidden({ timeout: 5000 });
            }

            // El libro debe importarse y abrirse mostrando su título en la pestaña/barra
            await expect(page.getByText(/Libro de Prueba QA/i).first()).toBeVisible({ timeout: 15000 });
            expect(pageErrors).toEqual([]);
        } finally {
            await app.close();
            fs.rmSync(userDataDir, { recursive: true, force: true });
            fs.rmSync(tmpBookDir, { recursive: true, force: true });
        }
    });

    test('permite omitir el tutorial de bienvenida con "Ver más tarde" sin crear perfil', async () => {
        const { app, page, userDataDir } = await launchIsolatedApp();
        const pageErrors = [];
        page.on('pageerror', err => pageErrors.push(err.message));

        try {
            const tutorialDialog = page.getByRole('dialog', { name: /Tutorial de bienvenida/i });
            await expect(tutorialDialog).toBeVisible({ timeout: 10000 });
            await tutorialDialog.getByRole('button', { name: /Ver más tarde/i }).click();
            await expect(tutorialDialog).toBeHidden({ timeout: 5000 });
            await expect(page.getByRole('button', { name: /Iniciar Sesión/i })).toBeVisible({ timeout: 5000 });
            expect(pageErrors).toEqual([]);
        } finally {
            await app.close();
            fs.rmSync(userDataDir, { recursive: true, force: true });
        }
    });
});
