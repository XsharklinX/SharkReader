const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const version = pkg.version;

const releaseDir = path.join(root, 'release');
fs.mkdirSync(releaseDir, { recursive: true });

const nsisSrc = path.join(root, 'src-tauri', 'target', 'release', 'bundle', 'nsis', `SharkReader_${version}_x64-setup.exe`);
const exeSrc = path.join(root, 'src-tauri', 'target', 'release', 'sharkreader.exe');

const exportsList = [
    { src: nsisSrc, dst: path.join(releaseDir, `SharkReader-Setup-${version}.exe`) },
    { src: exeSrc, dst: path.join(releaseDir, `SharkReader-Portable-${version}.exe`) },
];

for (const { src, dst } of exportsList) {
    if (!fs.existsSync(src)) {
        throw new Error(`Missing build artifact: ${src}`);
    }
    fs.copyFileSync(src, dst);
    const mb = (fs.statSync(dst).size / (1024 * 1024)).toFixed(2);
    console.log(`[release] Exported ${path.basename(dst)} (${mb} MB) -> ${dst}`);
}
