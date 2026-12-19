/**
 * Builds the standalone Windows GUI desktop application using Tauri v2 + Rust.
 *
 * Corporate security / AV-friendly advantages over Electron:
 *  - Produces a single lightweight native Windows executable (~8-15 MB) with embedded frontend assets.
 *  - ZERO `%TEMP%` extraction and ZERO bundled Chromium/Node DLLs (~312 MB -> ~10 MB).
 *  - Preserves user runtime data (.env, .last_mindmap.json, ypimg/) inside `release/YPmind_App/`.
 *
 * Usage:
 *  - `npm run build:folder` -> Builds `release/YPmind_App/YPmind.exe`
 *  - `npm run build:exe`    -> Builds both `release/YPmind_App/YPmind.exe` and `release/YPmind.exe`
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { build as viteBuild } from 'vite';

const folderOnly = process.argv.includes('--folder');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tauriDir = path.join(root, 'src-tauri');
const releaseDir = path.join(root, 'release');
const appFolderDir = path.join(releaseDir, 'YPmind_App');

const log = (msg) => console.log(`\n\x1b[36m▶ ${msg}\x1b[0m`);

function resolveCargoBin() {
  const cargoHomeBin = path.join(os.homedir(), '.cargo', 'bin');
  const candidate = path.join(cargoHomeBin, process.platform === 'win32' ? 'cargo.exe' : 'cargo');
  if (fs.existsSync(candidate)) {
    return {
      cargoCmd: candidate,
      env: {
        ...process.env,
        PATH: `${cargoHomeBin}${path.delimiter}${process.env.PATH || ''}`,
      },
    };
  }
  return { cargoCmd: 'cargo', env: process.env };
}

/**
 * Clean legacy Electron runtime files inside `release/YPmind_App` while preserving
 * user runtime data (.env, .last_mindmap.json, ypimg/).
 */
function cleanAppFolderPreservingUserData(appFolder) {
  const preserveNames = new Set(['.env', '.last_mindmap.json', 'ypimg']);
  fs.mkdirSync(appFolder, { recursive: true });
  for (const entry of fs.readdirSync(appFolder)) {
    if (preserveNames.has(entry)) continue;
    const fullPath = path.join(appFolder, entry);
    try {
      fs.rmSync(fullPath, { recursive: true, force: true });
    } catch (e) {
      console.warn(`Warning: could not remove ${entry}: ${e.message}`);
    }
  }
}

function copyExecutableSafely(srcExe, destExe) {
  fs.mkdirSync(path.dirname(destExe), { recursive: true });
  try {
    fs.copyFileSync(srcExe, destExe);
  } catch {
    const oldExe = `${destExe}.old.${Date.now()}`;
    fs.renameSync(destExe, oldExe);
    fs.copyFileSync(srcExe, destExe);
    try {
      fs.rmSync(oldExe, { force: true });
    } catch {
      // Old executable may still be running; cleaned up on next build
    }
  }
}

async function build() {
  // 1. Build Vite frontend into dist/ (embedded into the Rust binary by tauri-build)
  log('1/3: Building React/Vite frontend into dist/');
  await viteBuild({
    root,
    configFile: path.join(root, 'vite.config.ts'),
    logLevel: 'warn',
    build: {
      outDir: path.join(root, 'dist'),
      emptyOutDir: true,
    },
  });

  // 2. Compile Rust Tauri v2 release binary (with custom-protocol so dist/ is embedded in the exe)
  log('2/3: Compiling Tauri v2 Rust release executable (src-tauri, custom-protocol)');
  const { cargoCmd, env } = resolveCargoBin();
  execFileSync(
    cargoCmd,
    [
      'build',
      '--release',
      '--features',
      'custom-protocol',
      '--manifest-path',
      path.join(tauriDir, 'Cargo.toml'),
    ],
    {
      cwd: root,
      env,
      stdio: 'inherit',
    },
  );

  const candidateExes = [
    path.join(tauriDir, 'target', 'release', 'YPmind.exe'),
    path.join(tauriDir, 'target', 'release', 'ypmind-desktop.exe'),
  ];
  const builtExe = candidateExes.find((p) => fs.existsSync(p));
  if (!builtExe) {
    throw new Error(`Expected built executable not found in: ${path.join(tauriDir, 'target', 'release')}`);
  }

  // 3. Stage outputs in release/YPmind_App/ and release/YPmind.exe
  log('3/3: Packaging Tauri v2 native executable into release/');
  fs.mkdirSync(releaseDir, { recursive: true });
  cleanAppFolderPreservingUserData(appFolderDir);

  const folderExe = path.join(appFolderDir, 'YPmind.exe');
  copyExecutableSafely(builtExe, folderExe);

  const sizeMb = (fs.statSync(folderExe).size / 1024 / 1024).toFixed(2);
  console.log(
    `\n\x1b[32m✔ Tauri v2 folder app created (zero-extraction, user data preserved): ${folderExe} (${sizeMb} MB)\x1b[0m`,
  );

  if (!folderOnly) {
    const standaloneExe = path.join(releaseDir, 'YPmind.exe');
    copyExecutableSafely(builtExe, standaloneExe);
    console.log(
      `\x1b[32m✔ Tauri v2 standalone single executable created: ${standaloneExe} (${sizeMb} MB)\x1b[0m`,
    );
  }
}

build().catch((err) => {
  console.error('\n\x1b[31m[ERROR] Tauri v2 desktop build failed:\x1b[0m', err);
  process.exit(1);
});
