// Makes the Windows installer: release/Cinderpanda-Setup.exe and its SHA-256. Usage: node scripts/installer.mjs
// It holds only what the app needs to run. It is not signed, so Windows warns before it starts.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Arch, build, Platform } from 'electron-builder';

const root = join(import.meta.dirname, '..');
const out = join(root, 'release');
rmSync(out, { recursive: true, force: true });
mkdirSync(out);
rmSync(join(root, 'dist'), { recursive: true, force: true }); // nothing left over from older builds
for (const script of ['build.mjs', 'scripts/licenses.mjs']) execFileSync(process.execPath, [script, join(out, 'LICENSES.parts.txt')], { cwd: root, stdio: 'inherit' });

await build({
  projectDir: root,
  targets: Platform.WINDOWS.createTarget('nsis', Arch.x64),
  publish: 'never',
  config: {
    appId: 'cinderpanda.desktop', // the same as in src/main/identity.ts
    productName: 'Cinderpanda',
    copyright: 'Cinderpanda',
    directories: { output: 'release' },
    asar: false, // the core, the PDF thread and PowerShell read these files as ordinary files
    npmRebuild: false,
    files: [
      'dist/**', 'assets/**', 'prompts/**', 'skills/**', 'market/**', 'src/ui/i18n/*.json', 'package.json', '!node_modules/**',
      ...['cmaps', 'standard_fonts', 'wasm'].map((f) => ({ from: `node_modules/pdfjs-dist/${f}`, to: `node_modules/pdfjs-dist/${f}` })),
      ...['canvas', 'canvas-win32-x64-msvc'].map((f) => ({ from: `node_modules/@napi-rs/${f}`, to: `node_modules/@napi-rs/${f}` })),
    ],
    extraFiles: [{ from: 'release/LICENSES.parts.txt', to: 'LICENSES.parts.txt' }],
    electronLanguages: ['en-US', 'pl', 'de', 'fr', 'es', 'pt-BR', 'it', 'nl', 'ja', 'zh-CN', 'ko'],
    win: { icon: 'assets/icon.ico' },
    // For this user only, so it needs no administrator. Removing the app keeps the chats, keys and settings.
    publish: null,
    nsis: { oneClick: true, packElevateHelper: false, perMachine: false, deleteAppDataOnUninstall: false, artifactName: 'Cinderpanda-Setup.${ext}', shortcutName: 'Cinderpanda', uninstallDisplayName: 'Cinderpanda', differentialPackage: false },
  },
});

const file = join(out, 'Cinderpanda-Setup.exe');
const data = readFileSync(file);
const sha = createHash('sha256').update(data).digest('hex');
writeFileSync(`${file}.sha256`, `${sha}  Cinderpanda-Setup.exe\n`);
console.log(`${file}\n${(data.length / 1e6).toFixed(1)} MB, SHA-256 ${sha}`);
