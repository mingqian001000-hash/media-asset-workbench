'use strict';

const {
  app,
  BrowserWindow,
  ipcMain,
  dialog,
  shell,
  protocol,
  Menu,
  nativeImage,
  screen
} = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const fsp = fs.promises;
const crypto = require('node:crypto');
const os = require('node:os');
const { execFile } = require('node:child_process');
const { Readable } = require('node:stream');

const store = require('./store');
const { scanFolder } = require('./media');
const { listSubdirs, pathInfo, getDrives } = require('./files');
const { prepareProxy, extractThumb, killAll } = require('./transcode');
const { importSpreadsheet, exportSpreadsheet } = require('./importer');

const isDev = process.argv.includes('--dev');
const PRODUCT_NAME = '素材管理工作台';
const LEGACY_PRODUCT_NAME = '素材工作台';

app.setName(PRODUCT_NAME);

// 从旧版「素材工作台」平滑迁移本机数据，避免升级后丢失素材库和台账。
if (!process.env.MEDIADESK_USER_DATA) {
  const appData = app.getPath('appData');
  const oldDataDir = path.join(appData, LEGACY_PRODUCT_NAME);
  const newDataDir = path.join(appData, PRODUCT_NAME);
  if (fs.existsSync(oldDataDir) && !fs.existsSync(newDataDir)) {
    try {
      fs.renameSync(oldDataDir, newDataDir);
    } catch {
      try {
        fs.cpSync(oldDataDir, newDataDir, { recursive: true });
      } catch (err) {
        console.warn('旧版数据目录迁移失败：', err.message);
      }
    }
  }
}

// 可选：用独立的数据目录（便携/多套配置时使用）
if (process.env.MEDIADESK_USER_DATA) {
  app.setPath('userData', path.resolve(process.env.MEDIADESK_USER_DATA));
}

const CACHE_DIR = path.join(app.getPath('userData'), 'thumbs');
const PROXY_DIR = path.join(app.getPath('userData'), 'proxies');
const MIME = {
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.mkv': 'video/x-matroska',
  '.avi': 'video/x-msvideo',
  '.wmv': 'video/x-ms-wmv',
  '.flv': 'video/x-flv',
  '.ts': 'video/mp2t',
  '.mpeg': 'video/mpeg',
  '.mpg': 'video/mpeg',
  '.ogv': 'video/ogg',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp',
  '.avif': 'image/avif',
  '.tif': 'image/tiff',
  '.tiff': 'image/tiff',
  '.svg': 'image/svg+xml'
};

/* ------------------------------------------------------------------ */
/* 素材文件夹里的隐藏标记文件 .mediadesk.json                            */
/* 换电脑时跟着素材文件夹一起走，避免重复整理。                          */
/* ------------------------------------------------------------------ */

const SIDECAR_NAME = '.mediadesk.json';
const SIDECAR_FIELDS = [
  'name',
  'date',
  'projectType',
  'keywords',
  'vjshi',
  'xinpianchang',
  'sales',
  'income',
  'withdraw',
  'staff',
  'notes'
];

function sidecarPath(root) {
  return path.join(root, SIDECAR_NAME);
}

function pickRecord(rec) {
  const out = {};
  for (const field of SIDECAR_FIELDS) {
    const value = rec[field];
    if (field === 'keywords') out[field] = Array.isArray(value) ? value.filter(Boolean) : [];
    else if (field === 'sales' || field === 'income' || field === 'withdraw') out[field] = value ?? null;
    else out[field] = value ?? '';
  }
  out.updatedAt = rec.updatedAt || Date.now();
  return out;
}

function readSidecarSync(root) {
  try {
    const raw = fs.readFileSync(sidecarPath(root), 'utf8');
    const data = JSON.parse(raw);
    if (!data || data.app !== 'media-desk' || typeof data.records !== 'object' || !data.records) return null;
    return data;
  } catch {
    return null;
  }
}

function isBlankEntry(entry) {
  if (!entry) return true;
  if (entry.projectType || entry.staff || entry.notes || entry.vjshi || entry.xinpianchang) return false;
  if (entry.sales || entry.income || entry.withdraw) return false;
  return !(Array.isArray(entry.keywords) && entry.keywords.length);
}

function mergeEntries(existing, incoming) {
  const out = {};
  const keys = new Set([...Object.keys(existing || {}), ...Object.keys(incoming || {})]);
  for (const key of keys) {
    const a = existing ? existing[key] : null;
    const b = incoming ? incoming[key] : null;
    if (a && b) {
      const aBlank = isBlankEntry(a);
      const bBlank = isBlankEntry(b);
      if (aBlank && !bBlank) out[key] = b;
      else if (!aBlank && bBlank) out[key] = a;
      else out[key] = (a.updatedAt || 0) > (b.updatedAt || 0) ? a : b;
    } else {
      out[key] = b || a;
    }
  }
  return out;
}

function writeSidecarSync(root, entries) {
  const file = sidecarPath(root);
  const payload = {
    app: 'media-desk',
    version: 1,
    root: path.basename(root),
    updatedAt: Date.now(),
    updatedBy: os.hostname(),
    records: entries
  };
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(payload, null, 1), 'utf8');
  fs.renameSync(tmp, file);
  if (process.platform === 'win32') {
    try {
      execFile('attrib', ['+h', file], () => {});
    } catch {
      /* ignore */
    }
  }
  return file;
}

function sidecarWriteMerged(root, entries) {
  const existing = readSidecarSync(root);
  const merged = mergeEntries(existing ? existing.records : null, entries);
  const file = writeSidecarSync(root, merged);
  return { file, count: Object.keys(merged).length };
}

/* 退出时把本地库里的标记补写回各个素材文件夹（兜底） */
function flushAllSidecarsSync() {
  const data = store.get();
  const roots = new Set();
  if (data.settings.lastFolder) roots.add(data.settings.lastFolder);
  for (const root of data.settings.folders || []) roots.add(root);
  for (const lib of data.settings.libraries || []) {
    if (lib && lib.path) roots.add(lib.path);
  }

  for (const root of roots) {
    try {
      const abs = path.resolve(root);
      const entries = {};
      for (const rec of Object.values(data.records)) {
        if (!rec || !rec.path) continue;
        const rel = path.relative(abs, rec.path);
        if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) continue;
        entries[rel.split(path.sep).join('/')] = pickRecord(rec);
      }
      if (!Object.keys(entries).length) continue;
      const existing = readSidecarSync(abs);
      const hasData = Object.values(entries).some((entry) => !isBlankEntry(entry));
      if (!existing && !hasData) continue;
      sidecarWriteMerged(abs, entries);
    } catch (err) {
      console.error('[sidecar] 退出写入失败：', root, err.message);
    }
  }
}

protocol.registerSchemesAsPrivileged([  {
    scheme: 'media',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true,
      bypassCSP: true,
      corsEnabled: true
    }
  }
]);

let mainWindow = null;
let floatWin = null;
let floatInitPayload = null;

/* ------------------------------------------------------------------ */
/* media:// protocol : media://local/<encoded absolute path>            */
/* ------------------------------------------------------------------ */

async function handleMediaRequest(request) {
  try {
    const url = new URL(request.url);
    const raw = decodeURIComponent(url.pathname.replace(/^\/+/, ''));
    const filePath = path.normalize(raw);
    if (!path.isAbsolute(filePath)) {
      return new Response('Bad path', { status: 400 });
    }
    const stat = await fsp.stat(filePath);
    if (!stat.isFile()) return new Response('Not found', { status: 404 });

    const ext = path.extname(filePath).toLowerCase();
    const mime = MIME[ext] || 'application/octet-stream';
    const headers = {
      'Content-Type': mime,
      'Accept-Ranges': 'bytes',
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'no-cache'
    };

    const range = request.headers.get('range');
    if (range) {
      const m = /bytes=(\d*)-(\d*)/i.exec(range);
      if (m) {
        let start = m[1] === '' ? null : Number(m[1]);
        let end = m[2] === '' ? null : Number(m[2]);
        if (start === null && end !== null) {
          // suffix range: last N bytes
          start = Math.max(0, stat.size - end);
          end = stat.size - 1;
        }
        if (start === null) start = 0;
        if (end === null || end >= stat.size) end = stat.size - 1;
        if (start > end || start >= stat.size) {
          return new Response('Range not satisfiable', {
            status: 416,
            headers: { 'Content-Range': `bytes */${stat.size}` }
          });
        }
        const stream = fs.createReadStream(filePath, { start, end });
        return new Response(Readable.toWeb(stream), {
          status: 206,
          headers: {
            ...headers,
            'Content-Range': `bytes ${start}-${end}/${stat.size}`,
            'Content-Length': String(end - start + 1)
          }
        });
      }
    }

    const stream = fs.createReadStream(filePath);
    return new Response(Readable.toWeb(stream), {
      status: 200,
      headers: { ...headers, 'Content-Length': String(stat.size) }
    });
  } catch (err) {
    return new Response(`Error: ${err.message}`, { status: 404 });
  }
}

/* ------------------------------------------------------------------ */
/* window                                                              */
/* ------------------------------------------------------------------ */

function createWindow() {
  const bounds = store.get().settings.windowBounds || {};
  mainWindow = new BrowserWindow({
    width: bounds.width || 1500,
    height: bounds.height || 940,
    x: bounds.x,
    y: bounds.y,
    minWidth: 1100,
    minHeight: 680,
    backgroundColor: '#0c0e12',
    title: '素材管理工作台',
    icon:
      process.platform === 'darwin'
        ? path.join(__dirname, '..', '..', 'assets', 'icon.png')
        : path.join(__dirname, '..', '..', 'assets', 'icon.ico'),
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      webviewTag: true,
      spellcheck: false,
      autoplayPolicy: 'no-user-gesture-required'
    }
  });

  mainWindow.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));

  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
    if (isDev) mainWindow.webContents.openDevTools({ mode: 'detach' });
  });

  mainWindow.on('close', () => {
    if (!mainWindow) return;
    const b = mainWindow.getBounds();
    store.get().settings.windowBounds = { x: b.x, y: b.y, width: b.width, height: b.height };
    store.saveSoon(true);
  });

  mainWindow.on('closed', () => {
    if (floatWin && !floatWin.isDestroyed()) floatWin.close();
    mainWindow = null;
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
}

function openWebFloatWindow(payload = {}) {
  const urls = store.get().settings.platformUrls || {};
  const tab = payload.tab === 'xpc' ? 'xpc' : 'vjshi';
  const fallback = tab === 'xpc' ? urls.xinpianchang : urls.vjshi;
  const url = /^https?:/i.test(payload.url || '') ? payload.url : fallback || '';
  floatInitPayload = { url, tab, platformUrls: urls };

  if (floatWin && !floatWin.isDestroyed()) {
    floatWin.show();
    floatWin.focus();
    floatWin.webContents.send('float:init', floatInitPayload);
    return true;
  }

  const saved = store.get().settings.webFloatBounds || {};
  const work = screen.getPrimaryDisplay().workAreaSize;
  const width = Math.min(Math.max(520, saved.width || 760), Math.min(1200, work.width - 60));
  const height = Math.min(Math.max(420, saved.height || 820), Math.min(900, work.height - 60));
  floatWin = new BrowserWindow({
    width,
    height,
    x: saved.x,
    y: saved.y,
    minWidth: 420,
    minHeight: 320,
    backgroundColor: '#0c0e12',
    title: '平台网页 · 浮动面板',
    icon:
      process.platform === 'darwin'
        ? path.join(__dirname, '..', '..', 'assets', 'icon.png')
        : path.join(__dirname, '..', '..', 'assets', 'icon.ico'),
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      partition: 'persist:platform',
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      webviewTag: true,
      spellcheck: false
    }
  });

  floatWin.loadFile(path.join(__dirname, '..', 'renderer', 'float.html'));

  floatWin.once('ready-to-show', () => floatWin.show());

  floatWin.webContents.once('did-finish-load', () => {
    if (!floatWin || floatWin.isDestroyed() || !floatInitPayload) return;
    floatWin.webContents.send('float:init', floatInitPayload);
  });

  const saveFloatBounds = () => {
    if (!floatWin || floatWin.isDestroyed()) return;
    const b = floatWin.getBounds();
    store.get().settings.webFloatBounds = { x: b.x, y: b.y, width: b.width, height: b.height };
    store.saveSoon();
  };
  floatWin.on('resize', saveFloatBounds);
  floatWin.on('move', saveFloatBounds);
  floatWin.on('close', saveFloatBounds);

  floatWin.on('closed', () => {
    floatWin = null;
    floatInitPayload = null;
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('web:float-closed');
    }
  });

  floatWin.webContents.setWindowOpenHandler(({ url: target }) => {
    if (/^https?:/i.test(target)) shell.openExternal(target);
    return { action: 'deny' };
  });

  return true;
}

/* ------------------------------------------------------------------ */
/* IPC                                                                 */
/* ------------------------------------------------------------------ */

function registerIpc() {
  ipcMain.handle('app:bootstrap', async () => {
    return {
      records: store.get().records,
      settings: store.get().settings,
      version: app.getVersion()
    };
  });

  ipcMain.handle('folder:choose', async (_e, options = {}) => {
    const properties = ['openDirectory'];
    if (options && options.multi) properties.push('multiSelections');
    const result = await dialog.showOpenDialog(mainWindow, {
      title: (options && options.title) || '选择素材文件夹',
      defaultPath: options && options.defaultPath,
      properties
    });
    if (result.canceled || !result.filePaths.length) return null;
    return options && options.multi ? result.filePaths : result.filePaths[0];
  });

  ipcMain.handle('folder:scan', async (_e, dirPath, options = {}) => {
    if (typeof dirPath !== 'string' || !dirPath) throw new Error('无效的文件夹');
    return scanFolder(dirPath, { recursive: options && options.recursive !== false });
  });

  /* ---------------- 文件管理器：按层读取，不递归 ---------------- */

  ipcMain.handle('folder:subdirs', async (_e, dirPath) => {
    if (typeof dirPath !== 'string' || !path.isAbsolute(dirPath)) throw new Error('无效的文件夹');
    return listSubdirs(dirPath);
  });

  ipcMain.handle('folder:rename', async (_e, oldPath, newName) => {
    if (typeof oldPath !== 'string' || !path.isAbsolute(oldPath)) throw new Error('无效的文件夹');
    const source = path.resolve(oldPath);
    const name = String(newName || '').trim();
    if (!name) throw new Error('文件夹名称不能为空');
    if (name === '.' || name === '..') throw new Error('文件夹名称无效');
    if (/[\\/:*?"<>|]/.test(name) || /[\u0000-\u001f]/.test(name)) {
      throw new Error('文件夹名称不能包含 \\ / : * ? " < > |');
    }
    if (/[. ]$/.test(name)) throw new Error('文件夹名称不能以空格或点结尾');
    if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(name)) throw new Error('这是系统保留名称');
    if (name.length > 120) throw new Error('文件夹名称过长');

    let stat;
    try {
      stat = await fsp.stat(source);
    } catch {
      throw new Error('文件夹不存在');
    }
    if (!stat.isDirectory()) throw new Error('只能重命名文件夹');

    const parent = path.dirname(source);
    const target = path.join(parent, name);
    if (target === source) {
      return { oldPath: source, newPath: source, newName: name, unchanged: true };
    }
    if (fs.existsSync(target) && target.toLowerCase() !== source.toLowerCase()) {
      throw new Error('同一位置已经有同名文件夹');
    }

    const caseOnly = target.toLowerCase() === source.toLowerCase();
    try {
      if (caseOnly) {
        const temp = path.join(parent, `.rename-${Date.now()}-${process.pid}`);
        await fsp.rename(source, temp);
        await fsp.rename(temp, target);
      } else {
        await fsp.rename(source, target);
      }
    } catch (err) {
      if (err.code === 'EPERM' || err.code === 'EACCES' || err.code === 'EBUSY') {
        throw new Error('文件夹正在被占用或没有权限，请先停止播放/关闭里面的文件');
      }
      throw err;
    }

    const data = store.get();
    const oldLower = source.toLowerCase();
    const under = (value) => {
      if (typeof value !== 'string' || !value) return false;
      const lower = value.toLowerCase();
      return lower === oldLower || lower.startsWith(`${oldLower}${path.sep}`);
    };
    const replace = (value) => {
      if (typeof value !== 'string' || !value) return value;
      if (value.toLowerCase() === oldLower) return target;
      return `${target}${value.slice(source.length)}`;
    };

    for (const rec of Object.values(data.records || {})) {
      if (rec && under(rec.path)) rec.path = replace(rec.path);
    }
    for (const lib of data.settings.libraries || []) {
      if (!lib || !under(lib.path)) continue;
      lib.path = replace(lib.path);
      if (lib.path.toLowerCase() === target.toLowerCase()) lib.name = name;
    }
    data.settings.folders = (data.settings.libraries || []).map((lib) => lib.path);
    if (under(data.settings.lastFolder)) data.settings.lastFolder = replace(data.settings.lastFolder);
    if (under(data.settings.lastBrowsePath)) data.settings.lastBrowsePath = replace(data.settings.lastBrowsePath);
    store.saveSoon();

    return {
      oldPath: source,
      newPath: target,
      newName: name,
      libraries: data.settings.libraries || [],
      folders: data.settings.folders,
      lastFolder: data.settings.lastFolder || null
    };
  });

  ipcMain.handle('file:rename', async (_e, oldPath, newName) => {
    if (typeof oldPath !== 'string' || !path.isAbsolute(oldPath)) throw new Error('无效的文件');
    const source = path.resolve(oldPath);
    const name = String(newName || '').trim();
    if (!name) throw new Error('文件名不能为空');
    if (name === '.' || name === '..') throw new Error('文件名无效');
    if (/[\\/:*?"<>|]/.test(name) || /[\u0000-\u001f]/.test(name)) {
      throw new Error('文件名不能包含 \\ / : * ? " < > |');
    }
    if (/[. ]$/.test(name)) throw new Error('文件名不能以空格或点结尾');
    if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i.test(name)) {
      throw new Error('这是系统保留名称');
    }
    if (name.length > 200) throw new Error('文件名过长');

    let stat;
    try {
      stat = await fsp.stat(source);
    } catch {
      throw new Error('文件不存在');
    }
    if (!stat.isFile()) throw new Error('只能重命名文件');

    const parent = path.dirname(source);
    const target = path.join(parent, name);
    if (target === source) {
      return { oldPath: source, newPath: source, newName: name, unchanged: true, recordKey: null };
    }
    if (fs.existsSync(target) && target.toLowerCase() !== source.toLowerCase()) {
      throw new Error('同一位置已经有同名文件');
    }

    const caseOnly = target.toLowerCase() === source.toLowerCase();
    try {
      if (caseOnly) {
        const temp = path.join(parent, `.rename-${Date.now()}-${process.pid}`);
        await fsp.rename(source, temp);
        await fsp.rename(temp, target);
      } else {
        await fsp.rename(source, target);
      }
    } catch (err) {
      if (err.code === 'EPERM' || err.code === 'EACCES' || err.code === 'EBUSY') {
        throw new Error('文件正在被占用或没有权限，请先停止播放');
      }
      throw err;
    }

    const data = store.get();
    const oldLower = source.toLowerCase();
    let recordKey = null;
    let record = null;
    for (const [key, rec] of Object.entries(data.records || {})) {
      if (!rec || typeof rec.path !== 'string' || rec.path.toLowerCase() !== oldLower) continue;
      rec.path = target;
      rec.name = name;
      rec.updatedAt = Date.now();
      if (!recordKey) {
        recordKey = key;
        record = { ...rec };
      }
    }
    if (recordKey) store.saveSoon();

    return { oldPath: source, newPath: target, newName: name, recordKey, record };
  });

  ipcMain.handle('folder:roots', async () => {
    const quick = [];
    const seen = new Set();
    const push = (name, target) => {
      if (!target) return;
      const key = path.resolve(target).toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      quick.push({ name, path: target, kind: 'quick' });
    };
    const get = (name) => {
      try {
        return app.getPath(name);
      } catch {
        return null;
      }
    };
    push('桌面', get('desktop'));
    push('下载', get('downloads'));
    push('文档', get('documents'));
    push('图片', get('pictures'));
    push('视频', get('videos'));
    push('用户目录', get('home'));

    let drives = [];
    try {
      drives = await getDrives();
    } catch (err) {
      console.error('[files] 读取盘符失败：', err.message);
    }
    return { quick, drives };
  });

  ipcMain.handle('path:info', async (_e, target) => {
    if (typeof target !== 'string' || !path.isAbsolute(target)) {
      return { path: target, exists: false, isDirectory: false };
    }
    return pathInfo(target);
  });

  ipcMain.handle('record:ensure', async (_e, items) => {
    const data = store.get();
    const touched = {};
    for (const item of items || []) {
      if (!item || !item.key) continue;
      if (!data.records[item.key]) {
        data.records[item.key] = {
          key: item.key,
          name: item.name,
          path: item.path,
          date: item.date || '',
          projectType: '',
          keywords: [],
          vjshi: '',
          xinpianchang: '',
          sales: null,
          income: null,
          withdraw: null,
          staff: '',
          notes: '',
          width: null,
          height: null,
          duration: null,
          createdAt: Date.now(),
          updatedAt: Date.now()
        };
        touched[item.key] = data.records[item.key];
      } else {
        const rec = data.records[item.key];
        let recChanged = false;
        if (rec.path !== item.path) {
          rec.path = item.path;
          recChanged = true;
        }
        if (!rec.name && item.name) {
          rec.name = item.name;
          recChanged = true;
        }
        if (item.folderDate) {
          const recDate = String(rec.date || '')
            .replace(/[/.]/g, '-')
            .slice(0, 10);
          if (recDate !== item.folderDate) {
            rec.date = item.folderDate;
            recChanged = true;
          }
        }
        if (recChanged) touched[item.key] = rec;
      }
    }
    if (Object.keys(touched).length) store.saveSoon();
    return Object.keys(touched).length ? touched : null;
  });

  ipcMain.handle('record:save', async (_e, key, patch) => {
    if (typeof key !== 'string' || !key) throw new Error('无效的记录');
    const data = store.get();
    const rec = data.records[key] || { key, name: '', path: '', createdAt: Date.now() };
    Object.assign(rec, patch, { key, updatedAt: Date.now() });
    data.records[key] = rec;
    store.saveSoon();
    return rec;
  });

  ipcMain.handle('record:saveMany', async (_e, list) => {
    const data = store.get();
    for (const entry of list || []) {
      if (!entry || !entry.key || !entry.rec) continue;
      const rec = data.records[entry.key] || { key: entry.key, createdAt: Date.now() };
      Object.assign(rec, entry.rec, {
        key: entry.key,
        updatedAt: entry.rec.updatedAt || Date.now()
      });
      data.records[entry.key] = rec;
    }
    store.saveSoon(true);
    return data.records;
  });

  ipcMain.handle('sidecar:read', async (_e, root) => {
    if (typeof root !== 'string' || !root) return null;
    const data = readSidecarSync(root);
    if (!data) return null;
    return {
      records: data.records,
      updatedAt: data.updatedAt || 0,
      updatedBy: data.updatedBy || '',
      file: sidecarPath(root)
    };
  });

  ipcMain.handle('sidecar:write', async (_e, root, records, options) => {
    if (typeof root !== 'string' || !root) throw new Error('无效的文件夹');
    if (!records || typeof records !== 'object') throw new Error('无效的标记数据');
    if (options && options.replace) {
      const file = writeSidecarSync(root, records);
      return { file, count: Object.keys(records).length };
    }
    const existing = readSidecarSync(root);
    const merged = mergeEntries(existing ? existing.records : null, records);
    if (options && Array.isArray(options.remove)) {
      for (const key of options.remove) delete merged[key];
    }
    const file = writeSidecarSync(root, merged);
    return { file, count: Object.keys(merged).length };
  });

  ipcMain.handle('record:delete', async (_e, key) => {
    const data = store.get();
    if (data.records[key]) {
      delete data.records[key];
      store.saveSoon();
      return true;
    }
    return false;
  });

  ipcMain.handle('settings:save', async (_e, patch) => {
    const data = store.get();
    Object.assign(data.settings, patch || {});
    store.saveSoon();
    return data.settings;
  });

  ipcMain.handle('sheet:import', async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: '导入腾讯文档导出的表格',
      properties: ['openFile'],
      filters: [
        { name: '表格文件', extensions: ['xlsx', 'xls', 'csv'] },
        { name: '所有文件', extensions: ['*'] }
      ]
    });
    if (result.canceled || !result.filePaths.length) return null;
    const summary = importSpreadsheet(result.filePaths[0], store.get());
    store.saveSoon(true);
    return { ...summary, records: store.get().records };
  });

  ipcMain.handle('sheet:importPath', async (_e, filePath) => {
    if (typeof filePath !== 'string' || !filePath) throw new Error('无效的文件');
    const summary = importSpreadsheet(filePath, store.get());
    store.saveSoon(true);
    return { ...summary, records: store.get().records };
  });

  ipcMain.handle('sheet:export', async (_e, format) => {
    const stamp = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const defaultName = `素材台账_${stamp.getFullYear()}${pad(stamp.getMonth() + 1)}${pad(stamp.getDate())}`;
    const isCsv = format === 'csv';
    const result = await dialog.showSaveDialog(mainWindow, {
      title: '导出素材台账',
      defaultPath: path.join(app.getPath('documents'), `${defaultName}.${isCsv ? 'csv' : 'xlsx'}`),
      filters: isCsv
        ? [{ name: 'CSV', extensions: ['csv'] }]
        : [{ name: 'Excel 工作簿', extensions: ['xlsx'] }]
    });
    if (result.canceled || !result.filePath) return null;
    const out = exportSpreadsheet(result.filePath, store.get(), isCsv ? 'csv' : 'xlsx');
    return { path: out };
  });

  ipcMain.handle('sheet:exportWithPath', async (_e, filePath, format) => {
    const out = exportSpreadsheet(filePath, store.get(), format);
    return { path: out };
  });

  ipcMain.handle('web:floatOpen', async (_e, payload) => openWebFloatWindow(payload || {}));

  ipcMain.on('float:fill', (_e, payload) => {
    const url = typeof payload === 'string' ? payload : payload && payload.url;
    const keywords = payload && Array.isArray(payload.keywords) ? payload.keywords : [];
    if (mainWindow && !mainWindow.isDestroyed() && /^https?:/i.test(url || '')) {
      mainWindow.webContents.send('web:float-fill', { url, keywords });
    }
  });

  ipcMain.on('float:dock', (_e, payload) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('web:float-dock', payload || {});
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
    if (floatWin && !floatWin.isDestroyed()) floatWin.close();
  });

  ipcMain.on('float:close', () => {
    if (floatWin && !floatWin.isDestroyed()) floatWin.close();
  });

  ipcMain.on('float:ready', (event) => {
    if (!floatWin || floatWin.isDestroyed() || event.sender !== floatWin.webContents) return;
    if (floatInitPayload) event.sender.send('float:init', floatInitPayload);
  });

  ipcMain.handle('shell:showItem', (_e, filePath) => {
    if (typeof filePath === 'string' && filePath) shell.showItemInFolder(filePath);
  });

  ipcMain.handle('shell:openExternal', (_e, url) => {
    if (typeof url === 'string' && /^https?:/i.test(url)) return shell.openExternal(url);
    return false;
  });

  ipcMain.handle('shell:openMedia', async (_e, filePath) => {
    if (typeof filePath !== 'string' || !filePath) return 'invalid';
    return shell.openPath(filePath);
  });

  ipcMain.handle('shell:openDataFolder', () => {
    return shell.openPath(app.getPath('userData'));
  });

  ipcMain.handle('video:proxy', async (event, filePath) => {
    if (typeof filePath !== 'string' || !filePath) throw new Error('无效的视频文件');
    const sender = event.sender;
    const result = await prepareProxy(filePath, {
      cacheDir: PROXY_DIR,
      onProgress: (progress) => {
        if (sender && !sender.isDestroyed()) sender.send('video:proxy-progress', progress);
      }
    });
    return {
      url: toMediaUrl(result.file),
      file: result.file,
      cached: result.cached,
      duration: result.duration,
      width: result.width,
      height: result.height
    };
  });

  ipcMain.handle('video:thumb', async (_e, filePath) => {
    if (typeof filePath !== 'string' || !filePath) return null;
    const file = await extractThumb(filePath, CACHE_DIR);
    return file ? { url: toMediaUrl(file) } : null;
  });

  ipcMain.handle('thumb:image', async (_e, filePath) => {
    try {
      const key = await thumbKey(filePath);
      const file = path.join(CACHE_DIR, `${key}.jpg`);
      try {
        const stat = await fsp.stat(file);
        if (stat.isFile() && stat.size > 0) return { url: toMediaUrl(file) };
      } catch {
        /* not cached */
      }

      let image = null;
      try {
        image = await nativeImage.createThumbnailFromPath(filePath, { width: 320, height: 180 });
      } catch {
        image = null;
      }
      if (!image || image.isEmpty()) {
        const source = nativeImage.createFromPath(filePath);
        if (source.isEmpty()) return null;
        image = source.resize({ width: 320 });
      }
      await fsp.mkdir(CACHE_DIR, { recursive: true });
      await fsp.writeFile(file, image.toJPEG(78));
      return { url: toMediaUrl(file) };
    } catch {
      return null;
    }
  });

  ipcMain.handle('thumb:get', async (_e, filePath) => {
    try {
      const key = await thumbKey(filePath);
      const file = path.join(CACHE_DIR, `${key}.jpg`);
      if (fs.existsSync(file)) return { url: toMediaUrl(file) };
      return null;
    } catch {
      return null;
    }
  });

  ipcMain.handle('thumb:save', async (_e, filePath, dataUrl) => {
    try {
      if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/')) return null;
      const key = await thumbKey(filePath);
      await fsp.mkdir(CACHE_DIR, { recursive: true });
      const file = path.join(CACHE_DIR, `${key}.jpg`);
      const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
      await fsp.writeFile(file, Buffer.from(base64, 'base64'));
      return { url: toMediaUrl(file) };
    } catch {
      return null;
    }
  });

  ipcMain.handle('clipboard:copy', async (_e, text) => {
    const { clipboard } = require('electron');
    clipboard.writeText(String(text ?? ''));
    return true;
  });

  ipcMain.handle('window:toggleMaximize', () => {
    if (!mainWindow) return false;
    if (mainWindow.isMaximized()) mainWindow.unmaximize();
    else mainWindow.maximize();
    return mainWindow.isMaximized();
  });
}

async function thumbKey(filePath) {
  const stat = await fsp.stat(filePath);
  const raw = `${path.normalize(filePath).toLowerCase()}|${stat.size}|${stat.mtimeMs}`;
  return crypto.createHash('sha1').update(raw).digest('hex');
}

function toMediaUrl(absPath) {
  return `media://local/${encodeURIComponent(absPath)}`;
}

/* ------------------------------------------------------------------ */
/* lifecycle                                                           */
/* ------------------------------------------------------------------ */

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(async () => {
    store.init(path.join(app.getPath('userData'), 'library.json'));
    await fsp.mkdir(CACHE_DIR, { recursive: true });
    protocol.handle('media', handleMediaRequest);
    if (process.platform === 'darwin') {
      Menu.setApplicationMenu(
        Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }, { role: 'windowMenu' }])
      );
    } else {
      Menu.setApplicationMenu(null);
    }
    registerIpc();
    createWindow();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on('web-contents-created', (_event, contents) => {
    if (contents.getType() === 'webview') {
      contents.setWindowOpenHandler(({ url }) => {
        if (/^https?:/i.test(url)) {
          const host = contents.hostWebContents;
          if (floatWin && !floatWin.isDestroyed() && host === floatWin.webContents) {
            floatWin.webContents.send('float:open-url', { url });
          } else if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send('web:open-url', { url });
          }
        }
        return { action: 'deny' };
      });
      return;
    }
    contents.setWindowOpenHandler(({ url }) => {
      if (/^https?:/i.test(url)) shell.openExternal(url);
      return { action: 'deny' };
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      store.flush();
      app.quit();
    }
  });

  app.on('before-quit', () => {
    store.flush();
    try {
      killAll();
    } catch {
      /* ignore */
    }
    try {
      flushAllSidecarsSync();
    } catch (err) {
      console.error('[sidecar] 退出写回失败：', err.message);
    }
  });
}
