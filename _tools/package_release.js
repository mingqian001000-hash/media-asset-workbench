'use strict';

/**
 * 发布打包：先构建便携版，再生成带版本号的 ZIP 和 SHA256SUMS.txt。
 * 用法：node _tools/package_release.js
 */

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const pkg = require(path.join(root, 'package.json'));
const releaseRoot = path.join(root, 'release');
const appDir = path.join(releaseRoot, '素材管理工作台');
const zipName = `media-asset-workbench-v${pkg.version}-win-x64-portable.zip`;
const zipPath = path.join(releaseRoot, zipName);
const sumsPath = path.join(releaseRoot, 'SHA256SUMS.txt');

function log(message) {
  console.log(`[package] ${message}`);
}

function sha256(file) {
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(file));
  return hash.digest('hex');
}

function main() {
  log('构建便携版…');
  execFileSync(process.execPath, [path.join(__dirname, 'build_portable.js')], {
    cwd: root,
    stdio: 'inherit'
  });

  if (!fs.existsSync(path.join(appDir, '素材管理工作台.exe'))) {
    throw new Error('没有找到打包后的 素材管理工作台.exe');
  }

  if (fs.existsSync(zipPath)) fs.rmSync(zipPath, { force: true });

  log(`生成 ${zipName}…`);
  try {
    execFileSync(
      'tar.exe',
      ['-a', '-c', '-f', zipPath, '-C', releaseRoot, '素材管理工作台'],
      { cwd: root, stdio: 'inherit' }
    );
  } catch (err) {
    log(`tar 打包失败，改用 PowerShell Compress-Archive：${err.message}`);
    execFileSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-Command',
        `Compress-Archive -LiteralPath '${appDir.replace(/'/g, "''")}' -DestinationPath '${zipPath.replace(/'/g, "''")}' -Force`
      ],
      { cwd: root, stdio: 'inherit' }
    );
  }

  const digest = sha256(zipPath);
  const sizeMb = (fs.statSync(zipPath).size / 1024 / 1024).toFixed(1);
  fs.writeFileSync(sumsPath, `${digest}  ${zipName}\r\n`, 'utf8');

  log(`完成：${zipPath}`);
  log(`大小：${sizeMb} MB`);
  log(`SHA256：${digest}`);
  log(`校验文件：${sumsPath}`);
}

main();
