'use strict';

/**
 * CI 辅助：pnpm 的 Electron 包可能只安装了 JS 部分，二进制 dist 需要显式执行 install.js。
 * 本地已有 dist 时直接跳过。
 */

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const root = process.cwd();
const directDist = path.join(root, 'node_modules', 'electron', 'dist', 'electron.exe');
if (fs.existsSync(directDist)) {
  console.log('[electron] dist 已存在，跳过');
  process.exit(0);
}

const candidates = [path.join(root, 'node_modules', 'electron', 'install.js')];
const pnpmDir = path.join(root, 'node_modules', '.pnpm');
if (fs.existsSync(pnpmDir)) {
  for (const dir of fs.readdirSync(pnpmDir)) {
    if (!dir.startsWith('electron@')) continue;
    candidates.push(path.join(pnpmDir, dir, 'node_modules', 'electron', 'install.js'));
  }
}

const installer = candidates.find((file) => fs.existsSync(file));
if (!installer) {
  console.error('[electron] 找不到 Electron install.js，请先执行 pnpm install');
  process.exit(1);
}

console.log(`[electron] 下载运行时：${installer}`);
execFileSync(process.execPath, [installer], { cwd: path.dirname(installer), stdio: 'inherit' });
