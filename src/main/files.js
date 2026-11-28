'use strict';

/**
 * 文件管理用的轻量目录读取。
 * 和 media.js 的全量递归扫描不同，这里只读取「当前这一层」，
 * 供右侧文件管理器的树和列表按需展开，打开大硬盘也不会卡。
 */

const fs = require('node:fs');
const fsp = fs.promises;
const path = require('node:path');
const { execFile } = require('node:child_process');

const { VIDEO_EXT, IMAGE_EXT } = require('./media');

const SKIP_DIRS = /^(node_modules|System Volume Information|\$RECYCLE\.BIN|\.git)$/i;
const SOURCE_FOLDER = /^[（(]?\s*素材\s*[）)]?$/;

function isoDate(ms) {
  const d = new Date(ms);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function isHiddenName(name) {
  return !name || name.startsWith('.') || name === 'desktop.ini';
}

function extKind(ext) {
  if (VIDEO_EXT.has(ext)) return 'video';
  if (IMAGE_EXT.has(ext)) return 'image';
  return null;
}

function sortByName(a, b) {
  return a.name.localeCompare(b.name, 'zh-CN', { numeric: true });
}

function sortFolders(a, b) {
  const rankA = SOURCE_FOLDER.test(a.name.trim()) ? 1 : 0;
  const rankB = SOURCE_FOLDER.test(b.name.trim()) ? 1 : 0;
  return rankA - rankB || sortByName(a, b);
}

function basenameOf(target) {
  const base = path.basename(target);
  return base || target;
}

function parentOf(target) {
  const parent = path.dirname(target);
  return parent && parent !== target ? parent : null;
}

async function statDirectory(target) {
  const stat = await fsp.stat(target);
  if (!stat.isDirectory()) {
    const err = new Error('这不是一个文件夹');
    err.code = 'ENOTDIR';
    throw err;
  }
  return stat;
}

/**
 * 读取一个文件夹的直接子项：文件夹 + 图片/视频文件。
 * 返回的 dirs/files 都已经排好序。
 */
async function listDirectory(dir) {
  const root = path.resolve(dir);
  await statDirectory(root);

  let entries;
  try {
    entries = await fsp.readdir(root, { withFileTypes: true });
  } catch (err) {
    if (err.code === 'EACCES' || err.code === 'EPERM') {
      throw new Error('没有权限读取这个文件夹');
    }
    throw err;
  }

  const dirs = [];
  const files = [];

  for (const entry of entries) {
    const name = entry.name;
    if (isHiddenName(name)) continue;
    const full = path.join(root, name);

    if (entry.isDirectory()) {
      if (SKIP_DIRS.test(name)) continue;
      dirs.push({ name, path: full, kind: 'dir' });
      continue;
    }
    if (!entry.isFile()) continue;

    const ext = path.extname(name).toLowerCase();
    const type = extKind(ext);
    if (!type) continue;

    let stat;
    try {
      stat = await fsp.stat(full);
    } catch {
      continue;
    }
    files.push({
      name,
      path: full,
      ext,
      type,
      size: stat.size,
      mtime: stat.mtimeMs,
      date: isoDate(stat.mtimeMs),
      playable: type === 'video' ? ['.mp4', '.m4v', '.mov', '.webm', '.ogv'].includes(ext) : true
    });
  }

  dirs.sort(sortFolders);
  files.sort(sortByName);

  return {
    path: root,
    name: basenameOf(root),
    parent: parentOf(root),
    dirs,
    files,
    counts: {
      dirs: dirs.length,
      files: files.length,
      video: files.filter((f) => f.type === 'video').length,
      image: files.filter((f) => f.type === 'image').length
    }
  };
}

/** 只读取子文件夹，用于左侧目录树逐层展开（不 stat 文件，快）。 */
async function listSubdirs(dir) {
  const root = path.resolve(dir);
  await statDirectory(root);

  let entries;
  try {
    entries = await fsp.readdir(root, { withFileTypes: true });
  } catch (err) {
    if (err.code === 'EACCES' || err.code === 'EPERM') {
      throw new Error('没有权限读取这个文件夹');
    }
    throw err;
  }

  const dirs = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    if (isHiddenName(entry.name) || SKIP_DIRS.test(entry.name)) continue;
    dirs.push({ name: entry.name, path: path.join(root, entry.name), kind: 'dir' });
  }
  dirs.sort(sortFolders);
  return { path: root, name: basenameOf(root), parent: parentOf(root), dirs };
}

async function pathInfo(target) {
  try {
    const stat = await fsp.stat(target);
    return {
      path: target,
      exists: true,
      isDirectory: stat.isDirectory(),
      mtime: stat.mtimeMs,
      size: stat.size
    };
  } catch {
    return { path: target, exists: false, isDirectory: false };
  }
}

/* ------------------------------------------------------------------ */
/* 盘符 / 常用位置                                                       */
/* ------------------------------------------------------------------ */

const DRIVE_TYPE = {
  2: '可移动磁盘',
  3: '本地磁盘',
  4: '网络位置',
  5: '光驱',
  6: '内存盘'
};

let driveCache = null;

function powershellDrives() {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') return resolve([]);
    const script =
      '[Console]::OutputEncoding=[System.Text.UTF8Encoding]::new($false); ' +
      'Get-CimInstance Win32_LogicalDisk | Select-Object DeviceID,VolumeName,DriveType | ConvertTo-Json -Compress';
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
      { windowsHide: true, timeout: 3500, maxBuffer: 64 * 1024 },
      (err, stdout) => {
        if (err || !stdout) return resolve([]);
        try {
          const raw = JSON.parse(stdout);
          const list = Array.isArray(raw) ? raw : [raw];
          resolve(
            list
              .filter((d) => d && /^[A-Z]:$/i.test(String(d.DeviceID || '')))
              .map((d) => {
                const letter = String(d.DeviceID).slice(0, 2);
                const label = String(d.VolumeName || '').trim();
                const type = DRIVE_TYPE[Number(d.DriveType)] || '磁盘';
                return {
                  name: label ? `${label} (${letter})` : `${type} (${letter})`,
                  label,
                  path: `${letter}\\`,
                  kind: 'drive',
                  driveType: Number(d.DriveType) || 3
                };
              })
          );
        } catch {
          resolve([]);
        }
      }
    );
  });
}

async function darwinDrives() {
  const drives = [{ name: 'Macintosh HD', label: 'Macintosh HD', path: '/', kind: 'drive', driveType: 3 }];
  try {
    const entries = await fsp.readdir('/Volumes', { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
      const full = path.join('/Volumes', entry.name);
      try {
        const stat = await fsp.stat(full);
        if (!stat.isDirectory()) continue;
        if (fs.realpathSync(full) === '/') continue;
        drives.push({ name: entry.name, label: entry.name, path: full, kind: 'drive', driveType: 3 });
      } catch {
        /* ignore inaccessible volume */
      }
    }
  } catch {
    /* /Volumes may not be readable in some sandboxes */
  }
  return drives;
}

/** 枚举 Windows 盘符；macOS 使用 / 和 /Volumes 下的挂载卷。 */
async function getDrives() {
  if (driveCache && Date.now() - driveCache.at < 60_000) return driveCache.drives;

  if (process.platform === 'darwin') {
    const drives = await darwinDrives();
    driveCache = { at: Date.now(), drives };
    return drives;
  }

  let drives = await powershellDrives();
  if (!drives.length) {
    const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');
    const checked = await Promise.all(
      letters.map(async (letter) => {
        const root = `${letter}:\\`;
        try {
          const stat = await fsp.stat(root);
          if (!stat.isDirectory()) return null;
          return { name: `本地磁盘 (${letter}:)`, label: '', path: root, kind: 'drive', driveType: 3 };
        } catch {
          return null;
        }
      })
    );
    drives = checked.filter(Boolean);
  }

  // A: / B: 通常是软驱，没卷标就不显示
  drives = drives
    .filter((d) => d.driveType !== 2 || !/^[AB]:$/i.test(d.path))
    .sort((a, b) => a.path.localeCompare(b.path));

  driveCache = { at: Date.now(), drives };
  return drives;
}

module.exports = {
  listDirectory,
  listSubdirs,
  pathInfo,
  getDrives,
  basenameOf,
  parentOf
};
