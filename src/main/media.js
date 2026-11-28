'use strict';

const fs = require('node:fs');
const fsp = fs.promises;
const path = require('node:path');

const VIDEO_EXT = new Set([
  '.mp4', '.m4v', '.mov', '.webm', '.mkv', '.avi', '.wmv', '.flv', '.mpeg', '.mpg', '.ts', '.ogv'
]);
const IMAGE_EXT = new Set([
  '.jpg', '.jpeg', '.png', '.webp', '.gif', '.bmp', '.avif', '.tif', '.tiff', '.svg'
]);

const MAX_FILES = 6000;
const MAX_DEPTH = 5;
const SKIP_DIRS = /^(node_modules|System Volume Information|\$RECYCLE\.BIN|\.git)$/i;
const SOURCE_FOLDER = /^[（(]?\s*素材\s*[）)]?$/;

function sourceFolderRank(relPath) {
  return String(relPath || '')
    .split(/[\\/]/)
    .some((part) => SOURCE_FOLDER.test(part.trim()))
    ? 1
    : 0;
}

function isoDate(ms) {
  const d = new Date(ms);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function dateFromName(name) {
  const m = /((?:19|20)\d{2})[-_.年](\d{1,2})[-_.月](\d{1,2})/.exec(String(name || ''));
  if (!m) return '';
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return '';
  const p = (n) => String(n).padStart(2, '0');
  return `${year}-${p(month)}-${p(day)}`;
}

function folderDate(rootPath, relDir) {
  const segments = path
    .resolve(rootPath)
    .split(/[\\/]/)
    .filter(Boolean);
  segments.push(...String(relDir || '').split('/').filter(Boolean));
  for (let i = segments.length - 1; i >= 0; i -= 1) {
    const found = dateFromName(segments[i]);
    if (found) return found;
  }
  return '';
}

async function scanFolder(root, options = {}) {
  const rootPath = path.resolve(root);
  const recursive = options.recursive !== false;
  const items = [];
  let truncated = false;

  async function walk(dir, relDir, depth) {
    if (!recursive && depth > 0) return;
    if (items.length >= MAX_FILES) {
      truncated = true;
      return;
    }
    let entries;
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN', { numeric: true }));
    const dirDate = folderDate(rootPath, relDir);

    for (const entry of entries) {
      if (items.length >= MAX_FILES) {
        truncated = true;
        return;
      }
      const name = entry.name;
      if (!name || name.startsWith('.')) continue;
      const full = path.join(dir, name);

      if (entry.isDirectory()) {
        if (!recursive) continue;
        if (depth >= MAX_DEPTH || SKIP_DIRS.test(name)) continue;
        await walk(full, relDir ? `${relDir}/${name}` : name, depth + 1);
        continue;
      }
      if (!entry.isFile()) continue;

      const ext = path.extname(name).toLowerCase();
      const isVideo = VIDEO_EXT.has(ext);
      const isImage = IMAGE_EXT.has(ext);
      if (!isVideo && !isImage) continue;

      let stat;
      try {
        stat = await fsp.stat(full);
      } catch {
        continue;
      }
      items.push({
        name,
        path: full,
        relPath: relDir ? `${relDir}/${name}` : name,
        relDir: relDir || '',
        ext,
        size: stat.size,
        mtime: stat.mtimeMs,
        fileDate: isoDate(stat.mtimeMs),
        folderDate: dirDate,
        date: dirDate || isoDate(stat.mtimeMs),
        type: isVideo ? 'video' : 'image',
        playable: isVideo ? ['.mp4', '.m4v', '.mov', '.webm', '.ogv'].includes(ext) : true
      });
    }
  }

  await walk(rootPath, '', 0);

  items.sort(
    (a, b) =>
      sourceFolderRank(a.relPath) - sourceFolderRank(b.relPath) ||
      a.relPath.localeCompare(b.relPath, 'zh-CN', { numeric: true })
  );

  const dirs = [...new Set(items.map((i) => i.relDir))]
    .filter(Boolean)
    .map((d) => ({ dir: d, count: items.filter((i) => i.relDir === d || i.relDir.startsWith(`${d}/`)).length }));

  return {
    root: rootPath,
    items,
    truncated,
    limit: MAX_FILES,
    dirs,
    counts: {
      all: items.length,
      video: items.filter((i) => i.type === 'video').length,
      image: items.filter((i) => i.type === 'image').length
    }
  };
}

module.exports = { scanFolder, VIDEO_EXT, IMAGE_EXT };
