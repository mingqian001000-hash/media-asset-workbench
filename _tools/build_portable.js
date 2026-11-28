'use strict';

/**
 * 免安装版打包：把 Electron 运行时 + 应用代码 + 运行期依赖（xlsx 及其依赖）
 * 组装到 release/素材管理工作台/，双击 素材管理工作台.exe 即可运行。
 */

const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const outDir = path.join(root, 'release', '素材管理工作台');
const storeDir = path.join(root, 'node_modules', '.pnpm');

function log(msg) {
  console.log(`[build] ${msg}`);
}

function rmrf(target) {
  fs.rmSync(target, { recursive: true, force: true });
}

function copyDir(from, to) {
  fs.cpSync(from, to, { recursive: true, dereference: true });
}

function findInStore(name) {
  if (!fs.existsSync(storeDir)) return null;
  for (const dir of fs.readdirSync(storeDir)) {
    if (!dir.startsWith(`${name}@`)) continue;
    const candidate = path.join(storeDir, dir, 'node_modules', name);
    if (fs.existsSync(path.join(candidate, 'package.json'))) return candidate;
  }
  return null;
}

function findElectronDist() {
  const direct = path.join(root, 'node_modules', 'electron', 'dist');
  if (fs.existsSync(path.join(direct, 'electron.exe'))) return direct;
  if (fs.existsSync(storeDir)) {
    for (const dir of fs.readdirSync(storeDir)) {
      if (!dir.startsWith('electron@')) continue;
      const candidate = path.join(storeDir, dir, 'node_modules', 'electron', 'dist');
      if (fs.existsSync(path.join(candidate, 'electron.exe'))) return candidate;
    }
  }
  return null;
}

function collectDependencies() {
  const result = new Map();
  const queue = ['xlsx'];
  while (queue.length) {
    const name = queue.shift();
    if (result.has(name)) continue;
    const dir = findInStore(name) || path.join(root, 'node_modules', name);
    if (!dir || !fs.existsSync(path.join(dir, 'package.json'))) {
      log(`跳过未找到的依赖 ${name}`);
      continue;
    }
    result.set(name, dir);
    try {
      const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
      for (const dep of Object.keys(pkg.dependencies || {})) queue.push(dep);
    } catch (err) {
      log(`读取 ${name} 的 package.json 失败：${err.message}`);
    }
  }
  return result;
}

function main() {
  const electronDist = findElectronDist();
  if (!electronDist) {
    throw new Error('找不到 Electron 运行时，请先执行 pnpm install');
  }

  log(`清理 ${outDir}`);
  rmrf(outDir);
  fs.mkdirSync(outDir, { recursive: true });

  log('复制 Electron 运行时（约 350MB）…');
  copyDir(electronDist, outDir);

  const exeSrc = path.join(outDir, 'electron.exe');
  const exeDst = path.join(outDir, '素材管理工作台.exe');
  fs.renameSync(exeSrc, exeDst);

  const appDir = path.join(outDir, 'resources', 'app');
  fs.mkdirSync(appDir, { recursive: true });

  log('复制应用代码');
  copyDir(path.join(root, 'src'), path.join(appDir, 'src'));
  copyDir(path.join(root, 'assets'), path.join(appDir, 'assets'));
  if (fs.existsSync(path.join(root, 'docs'))) {
    copyDir(path.join(root, 'docs'), path.join(appDir, 'docs'));
  }
  if (fs.existsSync(path.join(root, 'bin'))) {
    copyDir(path.join(root, 'bin'), path.join(appDir, 'bin'));
  }
  fs.copyFileSync(path.join(root, 'README.md'), path.join(appDir, 'README.md'));
  for (const name of ['LICENSE', 'CHANGELOG.md', 'THIRD_PARTY_NOTICES.md']) {
    const source = path.join(root, name);
    if (fs.existsSync(source)) fs.copyFileSync(source, path.join(appDir, name));
  }

  const rootPkg = require(path.join(root, 'package.json'));
  const appPkg = {
    name: rootPkg.name,
    productName: rootPkg.productName,
    version: rootPkg.version,
    main: 'src/main/main.js',
    description: rootPkg.description,
    author: rootPkg.author,
    license: rootPkg.license,
    repository: rootPkg.repository
  };
  fs.writeFileSync(path.join(appDir, 'package.json'), JSON.stringify(appPkg, null, 2), 'utf8');

  log('复制运行期依赖（xlsx）…');
  const deps = collectDependencies();
  const nmDir = path.join(appDir, 'node_modules');
  fs.mkdirSync(nmDir, { recursive: true });
  for (const [name, dir] of deps) {
    const dest = path.join(nmDir, name);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    copyDir(dir, dest);
  }
  log(`依赖：${[...deps.keys()].join(', ')}`);

  // 默认 app 用不到，去掉减小体积
  rmrf(path.join(outDir, 'resources', 'default_app.asar'));

  const size = fs
    .readdirSync(outDir)
    .reduce((sum, name) => sum + fs.statSync(path.join(outDir, name)).size, 0);
  log(`完成：${exeDst}`);
}

main();
