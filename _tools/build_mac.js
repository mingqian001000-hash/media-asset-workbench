'use strict';

/**
 * macOS 打包（必须在 macOS 上运行）：
 *   node _tools/build_mac.js arm64
 *   node _tools/build_mac.js x64
 *
 * 生成未签名 .app 和 zip，便于内部测试/分发；正式对外发布建议再做 codesign + notarize。
 */

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

if (process.platform !== 'darwin') {
  console.error('macOS 版本必须在 macOS 机器上打包（@electron/packager 需要 macOS 环境）。');
  process.exit(1);
}

const root = path.resolve(__dirname, '..');
const pkg = require(path.join(root, 'package.json'));
const arch = process.argv[2] === 'x64' ? 'x64' : 'arm64';
const outDir = path.join(root, 'release', `mac-${arch}`);
const zipPath = path.join(root, 'release', `media-asset-workbench-v${pkg.version}-mac-${arch}.zip`);

function rmrf(target) {
  fs.rmSync(target, { recursive: true, force: true });
}

function findApp(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory() && entry.name.endsWith('.app')) return full;
    if (entry.isDirectory()) {
      const nested = findApp(full);
      if (nested) return nested;
    }
  }
  return null;
}

rmrf(outDir);
fs.mkdirSync(outDir, { recursive: true });

const args = [
  '--yes',
  '@electron/packager@20.3.1',
  '.',
  '素材管理工作台',
  '--platform=darwin',
  `--arch=${arch}`,
  `--out=${outDir}`,
  '--overwrite',
  '--prune',
  '--app-bundle-id=com.mingqian.mediaworkbench',
  `--app-version=${pkg.version}`,
  `--build-version=${pkg.version}`,
  '--app-copyright=Copyright © 2026 mingqian001000-hash',
  '--ignore=^/release',
  '--ignore=^/\\.git',
  '--ignore=^/_tools',
  '--ignore=^/\\.github'
];

execFileSync(process.platform === 'win32' ? 'npx.cmd' : 'npx', args, {
  cwd: root,
  stdio: 'inherit'
});

const appPath = findApp(outDir);
if (!appPath) throw new Error('没有找到打包后的 .app');

if (fs.existsSync(zipPath)) fs.rmSync(zipPath, { force: true });
execFileSync('ditto', ['-c', '-k', '--sequesterRsrc', '--keepParent', appPath, zipPath], {
  stdio: 'inherit'
});

console.log(`[mac] app: ${appPath}`);
console.log(`[mac] zip: ${zipPath}`);
