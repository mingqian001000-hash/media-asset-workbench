'use strict';

/* ================================================================== */
/* helpers                                                             */
/* ================================================================== */

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => [...document.querySelectorAll(sel)];

const MEDIA_VIDEO = /\.(mp4|m4v|mov|webm|ogv|mkv|avi|wmv|flv|mpeg|mpg|ts)$/i;
const MEDIA_IMAGE = /\.(jpg|jpeg|png|webp|gif|bmp|avif|tif|tiff|svg)$/i;

function fmtSize(bytes) {
  if (!bytes && bytes !== 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

function fmtDuration(sec) {
  if (!sec || !Number.isFinite(sec)) return '—';
  const total = Math.round(sec);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function fmtMoney(n) {
  if (n === null || n === undefined || n === '') return '¥0';
  const num = Number(n);
  if (!Number.isFinite(num)) return '¥0';
  return `¥${num.toLocaleString('zh-CN', { maximumFractionDigits: 2 })}`;
}

function normalizeKey(name) {
  const base = String(name || '').split(/[\\/]/).pop() || '';
  const noExt = base.replace(/\.[a-z0-9]{1,5}$/i, '');
  return noExt.replace(/\s+/g, ' ').trim().toLowerCase();
}

function pathKey(target) {
  const normalized = String(target || '')
    .replace(/\\/g, '/')
    .replace(/\/+/g, '/')
    .replace(/\/+$/, '')
    .toLowerCase();
  return normalized || '/';
}

function samePath(a, b) {
  return !!a && !!b && pathKey(a) === pathKey(b);
}

function splitKw(text) {
  return String(text || '')
    .split(/[,，、;；/|]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

const KW_MAX_COUNT = 30;
const KW_MAX_CHARS = 120;

function splitKeywords(value) {
  return String(value ?? '')
    .split(/[\s,，、;；/|]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function normalizeKeywords(value) {
  const raw = Array.isArray(value) ? value : [value];
  const seen = new Set();
  const out = [];
  for (const chunk of raw) {
    for (const token of splitKeywords(chunk)) {
      const key = token.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(token);
    }
  }
  return out;
}

function keywordText(value) {
  return normalizeKeywords(value).join(' ');
}

function keywordLimitState(value) {
  const list = normalizeKeywords(value);
  const text = list.join(' ');
  const length = list.reduce((sum, token) => sum + [...token].length, 0);
  return {
    list,
    text,
    count: list.length,
    length,
    overCount: list.length > KW_MAX_COUNT,
    overLength: length > KW_MAX_CHARS,
    valid: list.length <= KW_MAX_COUNT && length <= KW_MAX_CHARS
  };
}

function escapeHtml(text) {
  return String(text ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}

function debounce(fn, wait) {
  let t = null;
  return (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), wait);
  };
}

const mediaUrl = (p) => window.api.mediaUrl(p);

/* ================================================================== */
/* state                                                               */
/* ================================================================== */

const state = {
  items: [],
  itemByKey: new Map(),
  itemByPath: new Map(),
  records: {},
  settings: {},
  root: null,
  rootTruncated: false,
  recursive: false,
  listLimit: 120,
  tableLimit: 120,
  filter: '',
  subdir: '',
  sortBy: 'name',
  currentKey: null,
  view: 'player',
  tableSort: { by: 'date', dir: 'desc' },
  thumbs: new Map(),
  thumbQueue: [],
  thumbRunning: 0,
  saving: new Map(),
  saveTimer: null,
  sidecar: { count: 0, file: '', at: 0 },
  sidecarWarned: false,
  sidecarExists: false,
  webOpen: false,
  webTab: 'vjshi',
  imageScale: 1,
  proxy: {
    token: 0,
    convertingKey: null,
    playingKey: null,
    percent: 0
  },
  fm: {
    initialized: false,
    rootsLoading: false,
    quick: [],
    drives: [],
    activePath: null,
    expanded: new Set(),
    children: new Map(),
    loading: new Set(),
    missing: new Map(),
    scanned: new Set(),
    scanning: new Set(),
    navToken: 0
  }
};

/* ================================================================== */
/* boot                                                                */
/* ================================================================== */

async function boot() {
  bindEvents();
  bindInfoEvents();
  window.api.onProxyProgress(handleProxyProgress);
  window.api.onWebOpenUrl(handleWebOpenUrl);
  window.api.onWebFloatFill((payload) => {
    if (payload && payload.url) fillPlatformLink(payload.url, payload.keywords || []);
  });
  window.api.onWebFloatDock((payload) => {
    const url = (payload && payload.url) || '';
    if (/xinpianchang\.com/i.test(url)) state.webTab = 'xpc';
    else if (/vjshi\.com|guangchang\.com/i.test(url)) state.webTab = 'vjshi';
    if (state.webOpen) closeWebPanel();
    openWebPanel(url || undefined);
  });
  let boot;
  try {
    boot = await window.api.bootstrap();
  } catch (err) {
    toast(`启动失败：${err.message}`);
    return;
  }
  state.records = boot.records || {};
  state.settings = boot.settings || {};
  state.webTab = state.settings.webTab || 'vjshi';
  const versionEl = $('#appVersion');
  if (versionEl && boot.version) versionEl.textContent = `v${boot.version}`;
  normalizeLibraries();
  applySettingsToUi();
  applyFileTreeSettings();
  initFileTree();
  updateStats();

  const last = state.settings.lastFolder;
  if (last) {
    openFolder(last, { silent: true, restoreKey: state.settings.lastKey }).catch(() => {});
  } else {
    clearSelection();
  }
}

/* ================================================================== */
/* folder / scanning                                                   */
/* ================================================================== */

async function openFolder(dir, opts = {}) {
  if (!dir) return;
  state.fm.navToken++;
  const recursive =
    typeof opts.recursive === 'boolean' ? opts.recursive : state.settings.recursiveScope === true;

  // 切换文件夹前，先把当前文件夹的标记写回它的隐藏文件
  if (state.root && state.root !== dir) {
    flushSave();
    await writeSidecarNow();
  }

  $('#folderName').textContent = '扫描中…';
  $('#folderPath').textContent = dir;
  $('#filelist').innerHTML = '<div class="list-empty">正在扫描文件夹…</div>';

  let result;
  try {
    result = await window.api.scanFolder(dir, { recursive });
  } catch (err) {
    toast(`无法打开文件夹：${err.message}`);
    $('#folderName').textContent = '打开失败';
    return;
  }

  state.root = result.root;
  state.items = result.items;
  state.subdir = '';
  state.recursive = recursive;
  state.rootTruncated = !!result.truncated;
  state.listLimit = 120;
  const scope = $('#scopeRecursive');
  if (scope) scope.checked = recursive;

  const baseName = result.root.split(/[\\/]/).filter(Boolean).pop() || result.root;
  $('#folderName').textContent = baseName;
  $('#folderName').title = result.root;
  $('#folderPath').textContent = result.root;
  $('#folderPath').title = result.root;

  assignKeys();
  const items = state.items.map((it) => ({
    key: it.key,
    name: it.name,
    path: it.path,
    date: it.date,
    folderDate: it.folderDate,
    fileDate: it.fileDate
  }));
  try {
    const updated = await window.api.ensureRecords(items);
    if (updated) Object.assign(state.records, updated);
  } catch (err) {
    toast(`写入素材记录失败：${err.message}`);
  }

  // 读取素材文件夹里的隐藏标记文件（另一台电脑写下的标记）
  let mergeInfo = { total: 0, changed: 0 };
  state.sidecarExists = false;
  try {
    const side = await window.api.sidecarRead(result.root);
    if (side && side.records) {
      state.sidecarExists = true;
      mergeInfo = await mergeSidecarRecords(side.records);
    }
  } catch (err) {
    console.error('读取标记文件失败', err);
  }

  // 记住这个文件夹，退出时兜底写回；同时加入永久素材库
  if (opts.register !== false) {
    registerLibrary(result.root, { save: false });
  }
  const folderList = state.settings.libraries.map((lib) => lib.path);
  state.settings.folders = folderList;
  state.settings.lastFolder = result.root;
  window.api.saveSettings({
    lastFolder: result.root,
    folders: folderList,
    libraries: state.settings.libraries
  });

  renderDirChips(result);
  renderFileList();

  const restoreKey = opts.restoreKey && state.itemByKey.has(opts.restoreKey) ? opts.restoreKey : null;
  const restorePath = opts.restorePath ? state.itemByPath.get(pathKey(opts.restorePath)) : null;
  const firstVisible = filteredItems()[0];
  const target = restorePath ? restorePath.key : restoreKey || (firstVisible && firstVisible.key) || null;
  if (target) selectItem(target);
  else clearSelection();

  syncFileTree(result.root);
  updateStats();
  if (state.view === 'table') renderTable();

  if (mergeInfo.changed) {
    toast(`已从素材文件夹的标记文件更新 ${mergeInfo.changed} 条记录`);
  }
  // 把本地较新的标记补写回文件夹，保证另一台电脑能拿到
  scheduleSidecarWrite();
  if (result.truncated) {
    toast(`文件较多，仅载入前 ${result.limit} 个素材`);
  }
}

/* ------------------------------------------------------------------ */
/* .mediadesk.json 隐藏标记文件（跨电脑同步）                           */
/* ------------------------------------------------------------------ */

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

let sidecarTimer = null;

function isBlankRecord(rec) {
  if (!rec) return true;
  if (rec.projectType || rec.staff || rec.notes || rec.vjshi || rec.xinpianchang) return false;
  if (rec.sales || rec.income || rec.withdraw) return false;
  return !(rec.keywords || []).length;
}

function serializeRecord(rec) {
  const out = {};
  for (const field of SIDECAR_FIELDS) {
    const value = rec[field];
    if (field === 'keywords') out[field] = Array.isArray(value) ? [...value] : [];
    else if (field === 'sales' || field === 'income' || field === 'withdraw') out[field] = value ?? null;
    else out[field] = value ?? '';
  }
  out.updatedAt = rec.updatedAt || Date.now();
  return out;
}

async function mergeSidecarRecords(entries) {
  const changed = [];
  let total = 0;
  for (const item of state.items) {
    const entry = entries[item.relPath];
    if (!entry) continue;
    total += 1;
    const rec = state.records[item.key];
    if (!rec) continue;
    const recBlank = isBlankRecord(rec);
    const entryBlank = isBlankRecord(entry);
    // 空记录可以被填充；但空条目绝不能覆盖本地已有的标记
    if (!recBlank && (entryBlank || (entry.updatedAt || 0) <= (rec.updatedAt || 0))) continue;
    if (recBlank && entryBlank) continue;
    for (const field of SIDECAR_FIELDS) {
      if (entry[field] !== undefined) rec[field] = entry[field];
    }
    if (entry.updatedAt) rec.updatedAt = entry.updatedAt;

    if (item.folderDate) {
      const current = normalizeDateInput(rec.date);
      if (current !== item.folderDate) {
        rec.date = item.folderDate;
        rec.updatedAt = Date.now();
      }
    }
    changed.push({ key: item.key, rec: { ...rec } });
  }
  if (changed.length) {
    try {
      const records = await window.api.saveMany(changed);
      if (records) state.records = records;
    } catch (err) {
      console.error('合并标记失败', err);
    }
  }
  return { total, changed: changed.length };
}

function scheduleSidecarWrite(delay = 600) {
  if (!state.root) return;
  clearTimeout(sidecarTimer);
  sidecarTimer = setTimeout(() => {
    sidecarTimer = null;
    writeSidecarNow();
  }, delay);
}

async function writeSidecarNow(options = {}) {
  if (!state.root) return null;
  clearTimeout(sidecarTimer);
  sidecarTimer = null;

  const root = state.root;
  const rootPrefix = root.endsWith('\\') || root.endsWith('/') ? root : `${root}${pathSep()}`;
  const entries = {};
  const seen = new Set();

  for (const item of state.items) {
    const rec = state.records[item.key];
    if (!rec) continue;
    entries[item.relPath] = serializeRecord(rec);
    seen.add(item.key);
  }

  const lowerPrefix = rootPrefix.toLowerCase();
  if (state.recursive) {
    for (const rec of Object.values(state.records)) {
      if (!rec || !rec.path || seen.has(rec.key)) continue;
      if (!rec.path.toLowerCase().startsWith(lowerPrefix)) continue;
      const rel = rec.path.slice(rootPrefix.length).split(/[\\/]/).join('/');
      if (!rel) continue;
      entries[rel] = serializeRecord(rec);
    }
  }

  const hasData = Object.values(entries).some((entry) => !isBlankRecord(entry));
  if (!Object.keys(entries).length && !(options.remove && options.remove.length)) {
    return null;
  }
  if (!state.sidecarExists && !hasData) {
    // 只是浏览文件夹时不往里写文件；等真的有标记再创建
    return null;
  }

  try {
    const res = await window.api.sidecarWrite(root, entries, options);
    state.sidecarExists = true;
    state.sidecar = { count: res.count, file: res.file, at: Date.now() };
    return res;
  } catch (err) {
    if (!state.sidecarWarned) {
      state.sidecarWarned = true;
      toast(`无法写入素材文件夹的标记文件：${err.message}`);
    }
    return null;
  }
}

function pathSep() {
  const sample = state.root || '';
  return sample.includes('\\') ? '\\' : '/';
}

function recordRelPath(rec) {
  if (!state.root || !rec || !rec.path) return '';
  const prefix = state.root.endsWith('\\') || state.root.endsWith('/') ? state.root : `${state.root}${pathSep()}`;
  if (!rec.path.toLowerCase().startsWith(prefix.toLowerCase())) return '';
  return rec.path.slice(prefix.length).split(/[\\/]/).join('/');
}

function assignKeys() {
  const seen = new Set();
  state.itemByKey = new Map();
  state.itemByPath = new Map();
  for (const item of state.items) {
    const base = normalizeKey(item.name);
    let key = base;
    let n = 2;
    while (
      seen.has(key) ||
      (state.records[key] &&
        state.records[key].path &&
        !samePath(state.records[key].path, item.path))
    ) {
      key = `${base}#${n++}`;
    }
    seen.add(key);
    item.key = key;
    state.itemByKey.set(key, item);
    state.itemByPath.set(pathKey(item.path), item);
  }
}

function renderDirChips(result) {
  const host = $('#dirChips');
  if (!state.recursive) {
    host.innerHTML = '';
    return;
  }
  const dirs = (result.dirs || [])
    .filter((d) => !d.dir.includes('/'))
    .sort(
      (a, b) =>
        sourceFolderRank(a.dir) - sourceFolderRank(b.dir) ||
        a.dir.localeCompare(b.dir, 'zh-CN', { numeric: true })
    )
    .slice(0, 16);
  if (!dirs.length) {
    host.innerHTML = '';
    return;
  }
  host.innerHTML =
    `<button class="dir-chip active" data-dir="">全部 ${result.items.length}</button>` +
    dirs.map((d) => `<button class="dir-chip" data-dir="${escapeHtml(d.dir)}">${escapeHtml(d.dir)} ${d.count}</button>`).join('');
}

function renderFolderQuick() {
  const select = $('#folderQuick');
  if (!select) return;

  const libs = state.settings.libraries || [];
  const dirs = collectQuickDirs();
  const active = state.fm.activePath || state.root || '';

  let html = '<option value="">快速切换文件夹…</option>';
  let selectedValue = '';

  if (libs.length) {
    html += '<optgroup label="素材库">';
    for (const lib of libs) {
      const value = `lib|${lib.path}`;
      const selected = !!active && samePath(lib.path, active);
      if (selected) selectedValue = value;
      html += `<option value="${escapeHtml(value)}"${selected ? ' selected' : ''}>${escapeHtml(
        lib.name || baseNameOfPath(lib.path)
      )}</option>`;
    }
    html += '</optgroup>';
  }

  if (dirs.length) {
    html += '<optgroup label="当前库子文件夹">';
    for (const entry of dirs) {
      const full = joinSubdir(entry.dir);
      const value = `dir|${full}`;
      const selected = !!active && samePath(full, active);
      if (selected) selectedValue = value;
      const label = entry.count ? `${entry.dir}（${entry.count}）` : entry.dir;
      html += `<option value="${escapeHtml(value)}"${selected ? ' selected' : ''}>${escapeHtml(label)}</option>`;
    }
    html += '</optgroup>';
  }

  if (active && !selectedValue) {
    selectedValue = `current|${active}`;
    html += `<option value="${escapeHtml(selectedValue)}" selected>当前文件夹：${escapeHtml(
      baseNameOfPath(active) || active
    )}</option>`;
  }

  select.innerHTML = html;
  select.value = selectedValue;
  select.disabled = !libs.length && !dirs.length && !active;
  select.title = active || '快速切换素材库或子文件夹';
}

function collectQuickDirs() {
  const map = new Map();
  const walk = (key, prefix) => {
    const children = state.fm.children.get(key);
    if (!children) return;
    for (const child of children) {
      const rel = prefix ? `${prefix}/${child.name}` : child.name;
      if (!map.has(rel)) map.set(rel, { dir: rel, path: child.path, count: 0 });
      if (state.fm.expanded.has(pathKey(child.path))) {
        walk(pathKey(child.path), rel);
      }
    }
  };

  if (state.root) walk(pathKey(state.root), '');
  return [...map.values()].sort(
    (a, b) =>
      sourceFolderRank(a.dir) - sourceFolderRank(b.dir) ||
      a.dir.localeCompare(b.dir, 'zh-CN', { numeric: true })
  );
}

/* ================================================================== */
/* 文件管理（左侧文件夹树）                                              */
/* ================================================================== */

const FM_FOLDER_SVG =
  '<svg class="fm-svg" viewBox="0 0 24 24"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z" /></svg>';
const FM_DRIVE_SVG =
  '<svg class="fm-svg" viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="7" rx="2" /><rect x="3" y="13" width="18" height="6" rx="2" /><path d="M7 8.5h.01M7 16h.01" /></svg>';
const FM_HOME_SVG =
  '<svg class="fm-svg" viewBox="0 0 24 24"><path d="m4 10 8-6 8 6v9a1 1 0 0 1-1 1h-5v-6h-4v6H5a1 1 0 0 1-1-1v-9Z" /></svg>';

function baseNameOfPath(target) {
  return String(target || '').split(/[\\/]/).filter(Boolean).pop() || target;
}

function normalizeLibraries() {
  const rawLibs = Array.isArray(state.settings.libraries) ? state.settings.libraries : [];
  const legacy = Array.isArray(state.settings.folders) ? state.settings.folders : [];
  const seen = new Set();
  const libs = [];

  const add = (entry) => {
    const target = typeof entry === 'string' ? entry : entry && entry.path;
    if (!target || typeof target !== 'string') return;
    const key = pathKey(target);
    if (!key || seen.has(key)) return;
    seen.add(key);
    const name =
      (entry && typeof entry !== 'string' && entry.name) || baseNameOfPath(target) || target;
    libs.push({
      path: target,
      name,
      addedAt: (entry && entry.addedAt) || Date.now(),
      lastOpenedAt: (entry && entry.lastOpenedAt) || 0
    });
  };

  rawLibs.forEach(add);
  legacy.forEach(add);
  if (state.settings.lastFolder) add(state.settings.lastFolder);

  state.settings.libraries = libs;
  state.settings.folders = libs.map((lib) => lib.path);
  window.api.saveSettings({ libraries: libs, folders: state.settings.folders }).catch(() => {});
}

function registerLibrary(dir, options = {}) {
  if (!dir) return null;
  const libs = Array.isArray(state.settings.libraries) ? state.settings.libraries : [];
  const index = libs.findIndex((lib) => samePath(lib.path, dir));
  let lib;
  if (index >= 0) {
    lib = libs[index];
    libs.splice(index, 1);
  } else {
    lib = { path: dir, name: baseNameOfPath(dir) || dir, addedAt: Date.now() };
  }
  lib.lastOpenedAt = Date.now();
  libs.unshift(lib);
  if (libs.length > 30) libs.length = 30;

  state.settings.libraries = libs;
  state.settings.folders = libs.map((item) => item.path);
  state.fm.missing.delete(pathKey(dir));

  if (options.save !== false) {
    window.api
      .saveSettings({ libraries: libs, folders: state.settings.folders })
      .catch(() => {});
  }
  renderFmLibraries();
  renderFolderQuick();
  return lib;
}

function applyFileTreeSettings() {
  const dock = $('#fmDock');
  const toggle = $('#fmToggle');
  if (!dock || !toggle) return;
  const height = Math.max(
    100,
    Math.min(520, Number(state.settings.fileTreeHeight) || 280, Math.round(window.innerHeight * 0.58))
  );
  dock.style.height = `${height}px`;
  const collapsed = !!state.settings.fileTreeCollapsed;
  dock.classList.toggle('collapsed', collapsed);
  toggle.textContent = collapsed ? '展开' : '收起';
  const scope = $('#scopeRecursive');
  if (scope) scope.checked = state.settings.recursiveScope === true;
}

function initFileTree() {
  if (!state.fm.initialized) {
    state.fm.initialized = true;
    loadFmRoots();
  }
  renderFmLibraries();
  renderFmRoots();
  renderFolderQuick();
}

function syncFileTree(root) {
  if (!root) return;
  state.fm.activePath = root;
  renderFmLibraries();
  renderFmRoots();
  renderFolderQuick();
  if (!state.fm.expanded.has(pathKey(root))) toggleFmNode(root);
  scrollActiveTreeRow();
}

function toggleFileTree() {
  const dock = $('#fmDock');
  const toggle = $('#fmToggle');
  if (!dock || !toggle) return;
  const collapsed = !dock.classList.contains('collapsed');
  dock.classList.toggle('collapsed', collapsed);
  toggle.textContent = collapsed ? '展开' : '收起';
  state.settings.fileTreeCollapsed = collapsed;
  if (!collapsed) {
    const height = Math.max(100, Number(state.settings.fileTreeHeight) || 280);
    dock.style.height = `${height}px`;
  }
  window.api.saveSettings({ fileTreeCollapsed: collapsed }).catch(() => {});
}

function bindFileTreeResize() {
  const dock = $('#fmDock');
  const resizer = $('#fmDockResizer');
  if (!dock || !resizer) return;

  resizer.addEventListener('mousedown', (e) => {
    if (dock.classList.contains('collapsed')) return;
    e.preventDefault();
    const startY = e.clientY;
    const startHeight = dock.getBoundingClientRect().height;
    const maxHeight = Math.min(520, Math.round(window.innerHeight * 0.58));

    const onMove = (ev) => {
      const height = Math.min(maxHeight, Math.max(100, startHeight + (ev.clientY - startY)));
      dock.style.height = `${height}px`;
    };
    const onUp = () => {
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
      const height = Math.round(dock.getBoundingClientRect().height);
      state.settings.fileTreeHeight = height;
      window.api.saveSettings({ fileTreeHeight: height }).catch(() => {});
    };
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
  });

  resizer.addEventListener('dblclick', toggleFileTree);

  window.addEventListener(
    'resize',
    debounce(() => {
      if (dock.classList.contains('collapsed')) return;
      const max = Math.min(520, Math.round(window.innerHeight * 0.58));
      if (dock.getBoundingClientRect().height > max) dock.style.height = `${max}px`;
    }, 120)
  );
}

async function loadFmRoots() {
  if (state.fm.rootsLoading) return;
  state.fm.rootsLoading = true;
  renderFmRoots();
  try {
    const res = await window.api.roots();
    state.fm.quick = (res && res.quick) || [];
    state.fm.drives = (res && res.drives) || [];
    renderFmRoots();
  } catch (err) {
    const host = $('#fmRoots');
    if (host) host.innerHTML = `<div class="fm-tree-empty">读取磁盘失败：${escapeHtml(err.message)}</div>`;
  } finally {
    state.fm.rootsLoading = false;
  }
}

function renderFmLibraries() {
  const host = $('#fmLibs');
  if (!host) return;
  const side = host.closest('.fm-side');
  const scrollTop = side ? side.scrollTop : 0;
  const libs = state.settings.libraries || [];
  const count = $('#fmLibCount');
  if (count) count.textContent = libs.length ? String(libs.length) : '';
  if (!libs.length) {
    host.innerHTML = '<div class="fm-tree-empty">还没有素材库<br />点「＋ 添加」把常用文件夹放进来</div>';
    if (side) side.scrollTop = scrollTop;
    return;
  }
  host.innerHTML = libs
    .map((lib) =>
      fmNodeHtml(
        { name: lib.name || baseNameOfPath(lib.path), path: lib.path, kind: 'library', lib: lib },
        0
      )
    )
    .join('');
  if (side) side.scrollTop = scrollTop;
  checkLibraryStatus();
}

function renderFmRoots() {
  const host = $('#fmRoots');
  if (!host) return;
  const side = host.closest('.fm-side');
  const scrollTop = side ? side.scrollTop : 0;
  const nodes = [
    ...state.fm.drives.map((entry) => ({ ...entry, kind: 'drive' })),
    ...state.fm.quick.map((entry) => ({ ...entry, kind: 'quick' }))
  ];
  if (!nodes.length) {
    host.innerHTML = state.fm.rootsLoading
      ? '<div class="fm-tree-empty">正在读取磁盘…</div>'
      : '<div class="fm-tree-empty">没有可显示的位置</div>';
    if (side) side.scrollTop = scrollTop;
    return;
  }
  host.innerHTML = nodes.map((node) => fmNodeHtml(node, 0)).join('');
  if (side) side.scrollTop = scrollTop;
}

function fmNodeHtml(node, depth) {
  const key = pathKey(node.path);
  const isLibrary = node.kind === 'library';
  const isDrive = node.kind === 'drive';
  const isQuick = node.kind === 'quick';
  const open = state.fm.expanded.has(key);
  const loading = state.fm.loading.has(key);
  const loaded = state.fm.children.get(key);
  const missing = state.fm.missing.get(key) === false;
  const active =
    samePath(node.path, state.fm.activePath) ||
    (isLibrary && isInsidePath(state.fm.activePath, node.path));

  let childHtml = '';
  if (open) {
    if (loading) childHtml = fmTreeEmptyHtml('读取中…', depth + 1);
    else if (loaded && loaded.length)
      childHtml = loaded
        .map((child) => fmNodeHtml({ ...child, kind: 'dir' }, depth + 1))
        .join('');
  }

  const canExpand = !loaded || loaded.length > 0;
  const icon = isDrive ? FM_DRIVE_SVG : isQuick ? FM_HOME_SVG : FM_FOLDER_SVG;
  const cls = ['fm-row'];
  if (active) cls.push('active');
  if (isLibrary) cls.push('lib');
  if (missing) cls.push('missing');

  return `
    <div class="fm-node${open ? ' open' : ''}" data-path="${escapeHtml(node.path)}">
      <div class="${cls.join(' ')}" data-path="${escapeHtml(node.path)}" data-kind="${node.kind}" style="--depth:${depth}" title="${escapeHtml(node.path)}">
        <button class="fm-caret${canExpand ? '' : ' empty'}" data-caret="1" aria-label="展开">▸</button>
        ${icon}
        <span class="fm-name">${escapeHtml(node.name || baseNameOfPath(node.path))}</span>
        ${isLibrary ? '<span class="fm-tag">库</span>' : ''}
        ${isLibrary ? '<button class="fm-remove" data-remove="1" title="从素材库移除（不删文件）">×</button>' : ''}
      </div>
      <div class="fm-children">${childHtml}</div>
    </div>`;
}

function fmTreeEmptyHtml(text, depth) {
  if (!text) return '';
  return `<div class="fm-tree-empty" style="--depth:${depth}">${escapeHtml(text)}</div>`;
}

function checkLibraryStatus() {
  const libs = state.settings.libraries || [];
  const pending = libs.filter((lib) => !state.fm.missing.has(pathKey(lib.path)));
  if (!pending.length) return;
  Promise.all(
    pending.map(async (lib) => {
      try {
        const info = await window.api.pathInfo(lib.path);
        state.fm.missing.set(pathKey(lib.path), !!(info && info.exists && info.isDirectory));
      } catch {
        state.fm.missing.set(pathKey(lib.path), false);
      }
    })
  ).then(() => renderFmLibraries());
}

async function toggleFmNode(path) {
  const key = pathKey(path);
  if (state.fm.expanded.has(key)) {
    state.fm.expanded.delete(key);
    renderFmLibraries();
    renderFmRoots();
    renderFolderQuick();
    return;
  }

  state.fm.expanded.add(key);
  renderFmLibraries();
  renderFmRoots();
  renderFolderQuick();

  if (state.fm.children.has(key) || state.fm.loading.has(key)) return;
  state.fm.loading.add(key);
  renderFmLibraries();
  renderFmRoots();

  try {
    const res = await window.api.subdirs(path);
    state.fm.children.set(key, (res && res.dirs) || []);
  } catch (err) {
    state.fm.children.set(key, []);
    toast(`读取子文件夹失败：${err.message}`);
  } finally {
    state.fm.loading.delete(key);
    renderFmLibraries();
    renderFmRoots();
    renderFolderQuick();
  }
}

function removeLibrary(path) {
  const libs = (state.settings.libraries || []).filter((lib) => !samePath(lib.path, path));
  state.settings.libraries = libs;
  state.settings.folders = libs.map((lib) => lib.path);
  state.fm.missing.delete(pathKey(path));
  window.api.saveSettings({ libraries: libs, folders: state.settings.folders }).catch(() => {});
  renderFmLibraries();
  renderFolderQuick();
  toast('已从素材库移除（本地文件没有删除）');
}

function isInsidePath(child, parent) {
  if (!child || !parent) return false;
  const c = pathKey(child);
  const p = pathKey(parent);
  if (p === '/') return c.startsWith('/');
  return c === p || c.startsWith(`${p}/`);
}

function relativeSubdir(child, parent) {
  const c = String(child || '').replace(/[\\/]+$/, '');
  const p = String(parent || '').replace(/[\\/]+$/, '');
  if (c.length <= p.length) return '';
  return c
    .slice(p.length)
    .replace(/^[\\/]+/, '')
    .split(/[\\/]/)
    .join('/');
}

function joinSubdir(dir) {
  if (!state.root) return dir || '';
  if (!dir) return state.root;
  return `${state.root.replace(/[\\/]+$/, '')}${pathSep()}${dir.split('/').join(pathSep())}`;
}

function dirOfPath(target) {
  const text = String(target || '');
  const index = Math.max(text.lastIndexOf('\\'), text.lastIndexOf('/'));
  if (index < 0) return text;
  if (index === 0) return '/';
  let dir = text.slice(0, index);
  if (/^[A-Za-z]:$/.test(dir)) dir += '\\';
  return dir;
}

async function openRecordFile(key) {
  const rec = state.records[key];
  if (!rec || !rec.path) {
    toast('这条记录暂未关联本地文件');
    return false;
  }
  const dir = dirOfPath(rec.path);
  const underLibrary = (state.settings.libraries || []).some((lib) =>
    isInsidePath(rec.path, lib.path)
  );
  await openFolder(dir, { restorePath: rec.path, register: !underLibrary });
  return state.currentKey === key;
}

function setSubdir(dir, fullPath) {
  state.fm.navToken++;
  state.subdir = dir || '';
  state.listLimit = 120;
  state.fm.activePath = fullPath || state.root;
  const rootBase = state.root ? baseNameOfPath(state.root) : '素材';
  const subBase = dir ? baseNameOfPath(fullPath) : '';
  $('#folderName').textContent = subBase ? `${rootBase} / ${subBase}` : rootBase;
  $('#folderName').title = fullPath || state.root || '';
  $('#folderPath').textContent = fullPath || state.root || '';
  $('#folderPath').title = fullPath || state.root || '';
  $$('.dir-chip').forEach((chip) => chip.classList.toggle('active', (chip.dataset.dir || '') === state.subdir));
  renderFileList();
  updateCounter();
  const list = filteredItems();
  if (list.length && !list.some((it) => it.key === state.currentKey)) {
    selectItem(list[0].key);
  } else if (!list.length) {
    clearSelection();
  }
  renderFmLibraries();
  renderFmRoots();
  renderFolderQuick();
  scrollActiveTreeRow();
}

async function openLibraryFromManager(path) {
  if (!path) return;
  if (samePath(state.root, path)) {
    setSubdir('', state.root);
    return;
  }
  await openFolder(path);
}

async function ensureFolderItems(folder) {
  const key = pathKey(folder);
  const hasSome = state.items.some((item) => isInsidePath(item.path, folder));
  if (hasSome && !state.rootTruncated) {
    state.fm.scanned.add(key);
    return;
  }
  if (state.fm.scanned.has(key) || state.fm.scanning.has(key)) return;

  state.fm.scanning.add(key);
  try {
    const result = await window.api.scanFolder(folder);
    const prefix = relativeSubdir(folder, state.root);
    const known = new Set(state.items.map((item) => pathKey(item.path)));
    const additions = [];

    for (const item of result.items || []) {
      const itemKey = pathKey(item.path);
      if (known.has(itemKey)) continue;
      known.add(itemKey);
      const relPath = prefix ? `${prefix}/${item.relPath}` : item.relPath;
      const relDir = item.relDir
        ? prefix
          ? `${prefix}/${item.relDir}`
          : item.relDir
        : prefix;
      additions.push({ ...item, relPath, relDir });
    }

    if (additions.length) {
      state.items = state.items.concat(additions);
      assignKeys();
      try {
        const updated = await window.api.ensureRecords(
          additions.map((item) => ({
            key: item.key,
            name: item.name,
            path: item.path,
            date: item.date,
            folderDate: item.folderDate,
            fileDate: item.fileDate
          }))
        );
        if (updated) Object.assign(state.records, updated);
      } catch (err) {
        toast(`写入素材记录失败：${err.message}`);
      }
      updateStats();
      const allChip = document.querySelector('#dirChips .dir-chip[data-dir=""]');
      if (allChip) allChip.textContent = `全部 ${state.items.length}`;
      renderFolderQuick();
    }

    state.fm.scanned.add(key);
    if (result.truncated) {
      toast(`这个文件夹文件较多，仅载入了前 ${result.limit} 个素材`);
    }
  } catch (err) {
    toast(`读取文件夹失败：${err.message}`);
  } finally {
    state.fm.scanning.delete(key);
  }
}

async function fmNavigate(path) {
  if (!path) return;
  const token = ++state.fm.navToken;

  if (state.root && isInsidePath(path, state.root)) {
    if (!state.recursive) {
      if (samePath(path, state.root)) {
        setSubdir('', state.root);
        return;
      }
      await openFolder(path, { recursive: false, register: false });
      return;
    }
    await ensureFolderItems(path);
    if (token !== state.fm.navToken) return;
    setSubdir(samePath(path, state.root) ? '' : relativeSubdir(path, state.root), path);
    const hasItems = state.items.some((item) => isInsidePath(item.path, path));
    if (!hasItems && !state.fm.expanded.has(pathKey(path))) {
      toggleFmNode(path);
    }
    return;
  }

  const underLibrary = (state.settings.libraries || []).some((lib) => isInsidePath(path, lib.path));
  await openFolder(path, { register: !underLibrary });
}

function scrollActiveTreeRow() {
  requestAnimationFrame(() => {
    const rows = [...document.querySelectorAll('#fmLibs .fm-row.active, #fmRoots .fm-row.active')];
    if (!rows.length) return;
    const row = rows.find((el) => samePath(el.dataset.path, state.fm.activePath)) || rows[0];
    const host = row.closest('.fm-dock-body');
    if (!host) return;
    const rowRect = row.getBoundingClientRect();
    const hostRect = host.getBoundingClientRect();
    if (rowRect.top < hostRect.top || rowRect.bottom > hostRect.bottom) {
      row.scrollIntoView({ block: 'nearest' });
    }
  });
}

let treeClickTimer = null;

function onFmTreeClick(event) {
  const host = event.currentTarget;
  const remove = event.target.closest('[data-remove]');
  const row = event.target.closest('.fm-row');
  if (!row || !host.contains(row)) return;
  const path = row.dataset.path;

  if (remove) {
    event.preventDefault();
    event.stopPropagation();
    clearTimeout(treeClickTimer);
    removeLibrary(path);
    return;
  }

  if (event.target.closest('[data-caret]')) {
    event.preventDefault();
    event.stopPropagation();
    clearTimeout(treeClickTimer);
    toggleFmNode(path);
    return;
  }

  if (state.fm.missing.get(pathKey(path)) === false) {
    toast('这个文件夹已经不在原来的位置了');
    return;
  }

  if (row.dataset.kind === 'drive') {
    toggleFmNode(path);
    return;
  }

  clearTimeout(treeClickTimer);
  const kind = row.dataset.kind;
  treeClickTimer = setTimeout(() => {
    treeClickTimer = null;
    if (kind === 'library') openLibraryFromManager(path);
    else fmNavigate(path);
  }, 300);
}

function onFmTreeDblClick(event) {
  const row = event.target.closest('.fm-row');
  if (!row || !event.currentTarget.contains(row)) return;
  if (event.target.closest('[data-caret]')) return;
  event.preventDefault();
  clearTimeout(treeClickTimer);
  treeClickTimer = null;
  const kind = row.dataset.kind;
  if (kind === 'drive' || kind === 'quick') {
    toast('只能重命名文件夹，不能重命名磁盘或快捷位置');
    return;
  }
  startRenameFolder(row.dataset.path, row);
}

function replacePathPrefix(value, oldPath, newPath) {
  if (typeof value !== 'string' || !value) return value;
  const lower = value.toLowerCase();
  const oldLower = oldPath.toLowerCase();
  if (lower === oldLower) return newPath;
  if (lower.startsWith(`${oldLower}\\`) || lower.startsWith(`${oldLower}/`)) {
    return `${newPath}${value.slice(oldPath.length)}`;
  }
  return value;
}

async function handleFolderRenamed(result) {
  const oldPath = result.oldPath;
  const newPath = result.newPath;
  const oldLower = oldPath.toLowerCase();
  const under = (value) =>
    typeof value === 'string' &&
    (value.toLowerCase() === oldLower || value.toLowerCase().startsWith(`${oldLower}\\`) || value.toLowerCase().startsWith(`${oldLower}/`));

  state.settings.libraries = result.libraries || state.settings.libraries;
  state.settings.folders = result.folders || state.settings.folders;
  if (result.lastFolder) state.settings.lastFolder = result.lastFolder;

  for (const rec of Object.values(state.records)) {
    if (rec && under(rec.path)) rec.path = replacePathPrefix(rec.path, oldPath, newPath);
  }

  const remapKey = (value) => pathKey(replacePathPrefix(value, oldPath, newPath));
  state.fm.expanded = new Set([...state.fm.expanded].map(remapKey));
  state.fm.loading = new Set([...state.fm.loading].map(remapKey));
  if (state.fm.scanned) state.fm.scanned = new Set([...state.fm.scanned].map(remapKey));
  if (state.fm.scanning) state.fm.scanning = new Set([...state.fm.scanning].map(remapKey));
  const remappedChildren = new Map();
  for (const [key, list] of state.fm.children) {
    const newKey = remapKey(key);
    remappedChildren.set(
      newKey,
      (list || []).map((entry) => ({
        ...entry,
        path: replacePathPrefix(entry.path, oldPath, newPath),
        name: samePath(entry.path, oldPath) ? result.newName : entry.name
      }))
    );
  }
  state.fm.children = remappedChildren;
  state.fm.activePath = replacePathPrefix(state.fm.activePath, oldPath, newPath);
  state.fm.missing.clear();

  const currentRoot = state.root;
  const rootAffected = currentRoot && under(currentRoot);
  const itemsAffected = state.items.some((item) => under(item.path));
  if (rootAffected) state.root = replacePathPrefix(currentRoot, oldPath, newPath);

  renderFmLibraries();
  renderFmRoots();
  renderFolderQuick();

  if (rootAffected || itemsAffected) {
    await openFolder(state.root, {
      register: false,
      recursive: state.recursive,
      restoreKey: state.currentKey
    });
  } else {
    scrollActiveTreeRow();
  }
  toast(`文件夹已重命名为「${result.newName}」`);
}

function startRenameFolder(folderPath, row) {
  const path = folderPath;
  if (!path) return;
  const targetRow =
    row || [...document.querySelectorAll('#fmLibs .fm-row, #fmRoots .fm-row')].find((el) => samePath(el.dataset.path, path));
  if (!targetRow) return;
  const nameEl = targetRow.querySelector('.fm-name');
  if (!nameEl || targetRow.querySelector('.fm-rename')) return;

  const oldName = nameEl.textContent;
  const input = document.createElement('input');
  input.className = 'fm-rename';
  input.value = oldName;
  input.spellcheck = false;
  nameEl.replaceWith(input);
  input.focus();
  input.select();

  let done = false;
  const restore = () => {
    if (done) return;
    done = true;
    const span = document.createElement('span');
    span.className = 'fm-name';
    span.textContent = oldName;
    span.title = path;
    input.replaceWith(span);
  };

  const commit = async () => {
    if (done) return;
    const nextName = input.value.trim();
    if (!nextName || nextName === oldName) {
      restore();
      return;
    }
    if (/[\\/:*?"<>|]/.test(nextName) || /[. ]$/.test(nextName)) {
      toast('文件夹名称不能包含 \\ / : * ? " < > |，也不能以空格或点结尾');
      input.focus();
      input.select();
      return;
    }
    done = true;
    input.disabled = true;

    const current = state.itemByKey.get(state.currentKey);
    if (current && isInsidePath(current.path, path)) {
      const video = $('#video');
      video.pause();
      video.removeAttribute('src');
      video.load();
    }

    try {
      const result = await window.api.renameFolder(path, nextName);
      await handleFolderRenamed(result);
    } catch (err) {
      toast(`重命名失败：${err.message}`);
      done = false;
      input.disabled = false;
      input.value = oldName;
      input.focus();
      input.select();
    }
  };

  input.addEventListener('click', (e) => e.stopPropagation());
  input.addEventListener('dblclick', (e) => e.stopPropagation());
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      commit();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      restore();
    }
  });
  input.addEventListener('blur', () => {
    if (!done) commit();
  });
}

function startRenameFile(key) {
  const item = state.itemByKey.get(key);
  if (!item) return;
  const row = document.querySelector(`#filelist .file-item[data-key="${CSS.escape(key)}"]`);
  if (!row) return;
  const nameEl = row.querySelector('.file-name');
  if (!nameEl || row.querySelector('.file-rename')) return;

  const oldName = item.name;
  const oldRelPath = item.relPath;
  const input = document.createElement('input');
  input.className = 'file-rename';
  input.value = oldName;
  input.spellcheck = false;
  nameEl.replaceWith(input);
  input.focus();
  const dot = oldName.lastIndexOf('.');
  input.setSelectionRange(0, dot > 0 ? dot : oldName.length);

  let done = false;
  const restore = () => {
    if (done) return;
    done = true;
    const div = document.createElement('div');
    div.className = 'file-name';
    div.textContent = oldName;
    div.title = oldRelPath;
    input.replaceWith(div);
  };

  const commit = async () => {
    if (done) return;
    const nextName = input.value.trim();
    if (!nextName || nextName === oldName) {
      restore();
      return;
    }
    if (/[\\/:*?"<>|]/.test(nextName) || /[. ]$/.test(nextName)) {
      toast('文件名不能包含 \\ / : * ? " < > |，也不能以空格或点结尾');
      input.focus();
      input.select();
      return;
    }
    if (!MEDIA_VIDEO.test(nextName) && !MEDIA_IMAGE.test(nextName)) {
      toast('新文件名需要保留支持的图片/视频扩展名');
      input.focus();
      input.select();
      return;
    }

    done = true;
    input.disabled = true;

    if (state.currentKey === key) {
      const video = $('#video');
      video.pause();
      video.removeAttribute('src');
      video.load();
    }

    try {
      const result = await window.api.renameFile(item.path, nextName);
      await handleFileRenamed(result);
    } catch (err) {
      toast(`重命名失败：${err.message}`);
      done = false;
      input.disabled = false;
      input.value = nextName;
      input.focus();
      input.select();
    }
  };

  input.addEventListener('click', (e) => e.stopPropagation());
  input.addEventListener('dblclick', (e) => e.stopPropagation());
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      commit();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      restore();
    }
  });
  input.addEventListener('blur', () => {
    if (!done) commit();
  });
}

async function handleFileRenamed(result) {
  if (!result || result.unchanged) return;
  const oldKey = result.recordKey || null;
  const oldRec = result.record || (oldKey ? state.records[oldKey] : null);

  await openFolder(state.root, {
    register: false,
    recursive: state.recursive,
    restorePath: result.newPath
  });

  const newItem = state.itemByPath.get(pathKey(result.newPath));
  if (!newItem) {
    toast('文件已重命名，但新的扩展名不在支持范围内');
    return;
  }

  const newKey = newItem.key;
  if (oldRec) {
    const rec = {
      ...oldRec,
      key: newKey,
      name: result.newName,
      path: result.newPath,
      updatedAt: Date.now()
    };
    state.records[newKey] = rec;
    try {
      const saved = await window.api.saveRecord(newKey, rec);
      if (saved) state.records[newKey] = saved;
      if (oldKey && oldKey !== newKey) {
        await window.api.deleteRecord(oldKey);
        delete state.records[oldKey];
      }
    } catch (err) {
      toast(`更新素材记录失败：${err.message}`);
    }
  }

  if (state.currentKey !== newKey) selectItem(newKey, { scrollIntoView: true });
  else renderInfo(newItem);
  updateStats();
  toast(`文件已重命名为「${result.newName}」`);
}

function recordOf(key) {
  if (!state.records[key]) {
    state.records[key] = {
      key,
      name: (state.itemByKey.get(key) || {}).name || '',
      path: (state.itemByKey.get(key) || {}).path || '',
      keywords: [],
      sales: null,
      income: null,
      withdraw: null,
      date: (state.itemByKey.get(key) || {}).date || ''
    };
  }
  return state.records[key];
}

function searchMarkedAssets(query) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return [];
  const words = q.split(/\s+/).filter(Boolean);
  const hits = [];
  for (const rec of allRecords()) {
    const wordsList = normalizeKeywords(rec.keywords);
    if (!wordsList.length) continue;
    const keywords = wordsList.map((word) => word.toLowerCase());
    const name = String(rec.name || '').toLowerCase();
    const path = String(rec.path || '');
    const folder = dirOfPath(path);
    const haystack = [
      name,
      path,
      folder,
      rec.projectType,
      wordsList.join(' '),
      rec.staff,
      rec.notes,
      rec.vjshi,
      rec.xinpianchang
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    if (!words.every((word) => haystack.includes(word))) continue;

    let score = 0;
    for (const word of words) {
      if (keywords.some((keyword) => keyword === word)) continue;
      if (keywords.some((keyword) => keyword.startsWith(word))) score += 1;
      else if (keywords.some((keyword) => keyword.includes(word))) score += 2;
      else if (name.includes(word)) score += 3;
      else score += 4;
    }
    hits.push({ rec, folder, score });
  }
  hits.sort(
    (a, b) =>
      a.score - b.score ||
      String(b.rec.date || '').localeCompare(String(a.rec.date || '')) ||
      String(a.rec.name || '').localeCompare(String(b.rec.name || ''), 'zh-CN', { numeric: true })
  );
  return hits;
}

function hideSearchPop() {
  $('#searchPop').classList.add('hidden');
}

function renderSearchPop() {
  const host = $('#searchPop');
  const query = ($('#search').value || '').trim();
  if (!query) {
    host.innerHTML = '';
    hideSearchPop();
    return;
  }
  const hits = searchMarkedAssets(query);
  const visible = hits.slice(0, 20);
  host.innerHTML = `
    <div class="search-pop-head">
      <span>已标记素材 · 全库 ${hits.length} 条</span>
      <span>点击打开所在文件夹</span>
    </div>
    ${
      visible.length
        ? visible
            .map(({ rec, folder }) => {
              const folderText = folder ? `文件夹：${folder}` : '仅台账记录，没有本地文件';
              return `<button class="search-hit" type="button" data-search-key="${escapeHtml(rec.key)}" title="${escapeHtml(folderText)}">
                <div class="hit-top">
                  <span class="hit-name">${escapeHtml(rec.name || rec.key)}</span>
                  <span class="hit-kw">${escapeHtml(keywordText(rec.keywords))}</span>
                </div>
                <div class="hit-folder">${escapeHtml(folderText)}</div>
              </button>`;
            })
            .join('')
        : '<div class="search-empty">没有找到已标记的素材</div>'
    }
    ${hits.length > visible.length ? `<div class="search-pop-head"><span>还有 ${hits.length - visible.length} 条，继续输入可缩小范围</span></div>` : ''}
  `;
  host.classList.remove('hidden');
}

async function openSearchHit(key) {
  if (!key) return;
  $('#search').value = '';
  state.filter = '';
  state.listLimit = 120;
  hideSearchPop();
  if (state.view === 'table') switchView('player');
  const ok = await openRecordFile(key);
  if (ok) toast('已打开素材所在文件夹');
}

function matchesFilter(item, q) {
  if (!q) return true;
  const rec = state.records[item.key] || {};
  const haystack = [
    item.name,
    item.relPath,
    rec.projectType,
    keywordText(rec.keywords),
    rec.staff,
    rec.notes,
    rec.vjshi,
    rec.xinpianchang
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  return q
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((word) => haystack.includes(word));
}

const SOURCE_FOLDER_RE = /^[（(]?\s*素材\s*[）)]?$/;

function sourceFolderRank(relPath) {
  return String(relPath || '')
    .split(/[\\/]/)
    .some((part) => SOURCE_FOLDER_RE.test(part.trim()))
    ? 1
    : 0;
}

function filteredItems() {
  let list = state.items;
  if (state.subdir) {
    list = list.filter((it) => it.relDir === state.subdir || it.relDir.startsWith(`${state.subdir}/`));
  }
  list = list.filter((it) => matchesFilter(it, state.filter));
  const sorted = [...list];
  sorted.sort((a, b) => {
    const rank = sourceFolderRank(a.relPath) - sourceFolderRank(b.relPath);
    if (rank) return rank;

    if (state.sortBy === 'name') {
      return a.name.localeCompare(b.name, 'zh-CN', { numeric: true });
    }
    if (state.sortBy === 'date') {
      const ra = state.records[a.key] || {};
      const rb = state.records[b.key] || {};
      return String(rb.date || b.date).localeCompare(String(ra.date || a.date));
    }
    if (state.sortBy === 'sales' || state.sortBy === 'income') {
      const ra = Number((state.records[a.key] || {})[state.sortBy] || 0);
      const rb = Number((state.records[b.key] || {})[state.sortBy] || 0);
      return rb - ra;
    }
    return 0;
  });
  return sorted;
}

/* ================================================================== */
/* sidebar list                                                        */
/* ================================================================== */

function renderFileList() {
  const host = $('#filelist');
  thumbObserver.disconnect();
  const all = filteredItems();
  const total = all.length;
  const list = all.slice(0, state.listLimit);
  $('#listCount').textContent = state.filter
    ? `匹配 ${total} / ${state.items.length} 个素材${total > list.length ? ` · 显示 ${list.length}` : ''}`
    : total > list.length
      ? `${total} 个素材 · 显示 ${list.length}`
      : `${total} 个素材`;

  if (!total) {
    const emptyText = state.items.length
      ? '没有匹配的素材<br/>试试清空搜索词'
      : state.root
        ? state.recursive
          ? '这个文件夹里没有图片或视频'
          : '当前文件夹没有直接素材<br/>展开左侧子文件夹，或勾选「含子文件夹」'
        : '还没有素材<br/>点击左上角「打开文件夹」';
    host.innerHTML = `<div class="list-empty">${emptyText}</div>`;
    return;
  }

  const frag = document.createDocumentFragment();
  for (const item of list) {
    const rec = state.records[item.key] || {};
    const sales = rec.sales ? `${rec.sales} 次` : '';
    const kw = normalizeKeywords(rec.keywords)[0];
    const metaBits = [
      rec.projectType || (item.type === 'video' ? '视频' : '图片'),
      rec.staff || '',
      sales,
      kw ? `#${kw}` : ''
    ].filter(Boolean);

    const el = document.createElement('div');
    el.className = 'file-item' + (item.key === state.currentKey ? ' selected' : '');
    el.dataset.key = item.key;
    el.innerHTML = `
      <div class="thumb" data-thumb>
        <span class="ph">${item.type === 'video' ? 'VIDEO' : 'IMAGE'}</span>
        <span class="badge">${item.ext.replace('.', '').toUpperCase()}</span>
      </div>
      <div class="file-main">
        <div class="file-name" title="${escapeHtml(item.relPath)}">${escapeHtml(item.name)}</div>
        <div class="file-meta">${metaBits.map((b) => `<span>${escapeHtml(b)}</span>`).join('<span class="muted">·</span>')}</div>
      </div>`;
    frag.appendChild(el);
  }
  if (total > list.length) {
    const more = document.createElement('button');
    more.className = 'load-more';
    more.dataset.loadMore = '1';
    more.textContent = `加载更多（还剩 ${total - list.length} 个）`;
    frag.appendChild(more);
  }
  host.innerHTML = '';
  host.appendChild(frag);

  observeThumbs();
}

const thumbObserver = new IntersectionObserver(
  (entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      const el = entry.target;
      thumbObserver.unobserve(el);
      const row = el.closest('.file-item');
      if (!row) continue;
      const item = state.itemByKey.get(row.dataset.key);
      if (item) loadThumb(item, el);
    }
  },
  { root: $('#filelist'), rootMargin: '120px' }
);

function observeThumbs() {
  $$('#filelist .thumb').forEach((el) => {
    const row = el.closest('.file-item');
    const item = state.itemByKey.get(row?.dataset.key);
    if (!item) return;
    const cached = state.thumbs.get(item.path);
    if (cached) setThumbSrc(el, cached);
    else thumbObserver.observe(el);
  });
}

function setThumbSrc(el, src) {
  const img = new Image();
  img.onload = () => {
    el.innerHTML = `<img src="${src}" alt="" /><span class="badge">${el.querySelector('.badge')?.textContent || ''}</span>`;
  };
  img.src = src;
}

async function loadThumb(item, el) {
  const cacheKey = item.path;
  if (state.thumbs.has(cacheKey)) {
    setThumbSrc(el, state.thumbs.get(cacheKey));
    return;
  }
  try {
    const res = await window.api.getThumb(item.path);
    if (res && res.url) {
      state.thumbs.set(cacheKey, res.url);
      setThumbSrc(el, res.url);
      return;
    }
  } catch {
    /* ignore */
  }
  if (item.type === 'image') {
    try {
      const res = await window.api.imageThumb(item.path);
      if (res && res.url) {
        state.thumbs.set(cacheKey, res.url);
        setThumbSrc(el, res.url);
        return;
      }
    } catch {
      /* fall through */
    }
    setThumbSrc(el, mediaUrl(item.path));
    return;
  }
  state.thumbQueue.push({ item, el });
  pumpThumbs();
}

function pumpThumbs() {
  while (state.thumbRunning < 2 && state.thumbQueue.length) {
    const job = state.thumbQueue.shift();
    state.thumbRunning++;
    generateThumb(job.item)
      .then((url) => {
        if (url) {
          state.thumbs.set(job.item.path, url);
          if (job.el.isConnected) setThumbSrc(job.el, url);
        }
      })
      .catch(() => {})
      .finally(() => {
        state.thumbRunning--;
        pumpThumbs();
      });
  }
}

function generateThumb(item) {
  if (item.ext === '.mov') {
    return window.api
      .extractThumb(item.path)
      .then((res) => (res && res.url ? res.url : null))
      .catch(() => null);
  }
  return new Promise((resolve) => {
    const video = document.createElement('video');
    video.muted = true;
    video.preload = 'auto';
    video.crossOrigin = 'anonymous';
    let settled = false;
    const finish = (url) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      video.removeAttribute('src');
      try { video.load(); } catch {}
      resolve(url || null);
    };
    const timer = setTimeout(() => finish(null), 15000);

    video.addEventListener('loadeddata', () => {
      try {
        const t = Math.min(1.2, (video.duration || 3) * 0.15);
        video.currentTime = Number.isFinite(t) && t > 0 ? t : 0.1;
      } catch {
        capture();
      }
    });
    video.addEventListener('seeked', capture);
    video.addEventListener('error', () => finish(null));

    function capture() {
      if (!video.videoWidth) return finish(null);
      const w = 320;
      const h = Math.max(2, Math.round((w * video.videoHeight) / video.videoWidth));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      canvas.getContext('2d').drawImage(video, 0, 0, w, h);
      let dataUrl = '';
      try {
        dataUrl = canvas.toDataURL('image/jpeg', 0.72);
      } catch {
        return finish(null);
      }
      window.api
        .saveThumb(item.path, dataUrl)
        .then((res) => finish(res && res.url ? res.url : dataUrl))
        .catch(() => finish(dataUrl));
    }

    video.src = mediaUrl(item.path);
  });
}

/* ================================================================== */
/* selection + player                                                  */
/* ================================================================== */

function ensureListLimitFor(key) {
  if (!key) return;
  const all = filteredItems();
  const index = all.findIndex((item) => item.key === key);
  if (index < 0 || index < state.listLimit) return;
  state.listLimit = Math.ceil((index + 1) / 120) * 120;
  renderFileList();
}

function selectItem(key, opts = {}) {
  const item = state.itemByKey.get(key);
  if (!item) return;
  flushSave();
  ensureListLimitFor(key);
  state.currentKey = key;
  state.settings.lastKey = key;
  window.api.saveSettings({ lastKey: key });

  $$('#filelist .file-item').forEach((el) => el.classList.toggle('selected', el.dataset.key === key));
  const row = document.querySelector(`#filelist .file-item[data-key="${CSS.escape(key)}"]`);
  if (row && opts.scrollIntoView) row.scrollIntoView({ block: 'nearest' });

  renderStage(item);
  renderInfo(item);
  updateCounter();
  updateWebSaveButton();
}

function clearSelection() {
  state.currentKey = null;
  state.proxy.token++;
  state.proxy.convertingKey = null;
  state.proxy.playingKey = null;
  hideProxyOverlay();
  $('#stageTitle').textContent = '—';
  $('#stageCounter').textContent = '';
  $('#player').className = 'player';
  $('#video').removeAttribute('src');
  $('#image').removeAttribute('src');
  $('#empty').classList.remove('hidden');
  $('#unsupported').classList.add('hidden');
  $('#mediaChips').innerHTML = '';
  renderInfo(null);
  updateWebSaveButton();
}

function showProxyOverlay(item) {
  state.proxy.percent = 0;
  $('#proxyTitle').textContent = `正在准备 ${item.ext.replace('.', '').toUpperCase()} 预览…`;
  $('#proxyBar').style.width = '0%';
  $('#proxyHint').textContent = '第一次打开这种 MOV 会生成预览文件，之后同一条素材可以直接播放。';
  $('#proxy').classList.remove('hidden');
}

function hideProxyOverlay() {
  const el = $('#proxy');
  if (el) el.classList.add('hidden');
}

function handleProxyProgress(progress) {
  if (!progress || !state.proxy.convertingKey) return;
  const item = state.itemByKey.get(state.proxy.convertingKey);
  if (!item || !samePath(item.path, progress.path)) return;

  const percent = typeof progress.percent === 'number' ? progress.percent : 0;
  state.proxy.percent = percent;
  const bar = $('#proxyBar');
  if (bar) bar.style.width = `${Math.max(percent > 0 ? 3 : 0, Math.min(100, percent))}%`;

  const title = $('#proxyTitle');
  if (title) {
    title.textContent =
      percent >= 100 ? '预览已生成，正在载入…' : `正在准备 MOV 预览… ${Math.max(0, percent)}%`;
  }
  const hint = $('#proxyHint');
  if (hint) {
    const time = Number.isFinite(progress.time) ? fmtDuration(progress.time) : '';
    const total = Number.isFinite(progress.duration) && progress.duration > 0 ? fmtDuration(progress.duration) : '';
    hint.textContent = time
      ? `已处理 ${time}${total ? ` / ${total}` : ''}，转换在后台继续，可以先去浏览别的素材。`
      : '第一次打开这种 MOV 会生成预览文件，之后同一条素材可以直接播放。';
  }
}

function showUnsupported(item, message) {
  hideProxyOverlay();
  $('#unsupported').classList.remove('hidden');
  $('#unsupportedHint').textContent =
    message || `${item.ext} 格式可能使用了浏览器不支持的解码器，可以调用系统播放器打开。`;
}

async function startMovProxy(item, token) {
  if (!item || state.currentKey !== item.key || state.proxy.convertingKey === item.key) return;
  state.proxy.convertingKey = item.key;
  showProxyOverlay(item);

  try {
    const result = await window.api.prepareProxy(item.path);
    if (state.proxy.token !== token || state.currentKey !== item.key) return;
    if (!result || !result.url) throw new Error('没有生成预览文件');

    const rec = recordOf(item.key);
    const patch = {};
    if (result.width && result.width !== rec.width) {
      rec.width = result.width;
      patch.width = result.width;
    }
    if (result.height && result.height !== rec.height) {
      rec.height = result.height;
      patch.height = result.height;
    }
    if (result.duration && (!rec.duration || Math.abs(rec.duration - result.duration) > 0.5)) {
      rec.duration = result.duration;
      patch.duration = result.duration;
    }
    if (Object.keys(patch).length) queueSave(item.key, patch);

    state.proxy.convertingKey = null;
    state.proxy.playingKey = item.key;
    state.proxy.percent = 100;
    hideProxyOverlay();
    $('#unsupported').classList.add('hidden');

    const video = $('#video');
    $('#player').className = 'player has-video';
    video.src = result.url;
    video.load();
    video.play().catch(() => {});
    renderMediaChips(item);
    renderFileInfo(item);
  } catch (err) {
    if (state.proxy.token !== token || state.currentKey !== item.key) return;
    state.proxy.convertingKey = null;
    showUnsupported(item, `MOV 预览生成失败：${err.message}`);
  }
}

function renderStage(item) {
  const video = $('#video');
  const image = $('#image');
  const player = $('#player');
  const empty = $('#empty');
  const unsupported = $('#unsupported');
  const token = ++state.proxy.token;

  state.proxy.convertingKey = null;
  state.proxy.playingKey = null;
  state.proxy.percent = 0;
  hideProxyOverlay();

  empty.classList.add('hidden');
  unsupported.classList.add('hidden');
  video.pause();
  video.removeAttribute('src');
  video.load();
  image.removeAttribute('src');
  state.imageScale = 1;
  image.style.transform = '';

  $('#stageTitle').textContent = item.relPath;
  $('#stageTitle').title = item.path;

  if (item.type === 'video') {
    player.className = 'player has-video';
    video.src = mediaUrl(item.path);
    video.load();
    video.play().catch(() => {});
  } else {
    player.className = 'player has-image';
    image.src = mediaUrl(item.path);
    image.alt = item.name;
  }

  video.onloadedmetadata = () => {
    const rec = recordOf(item.key);
    const fromProxy = state.proxy.playingKey === item.key;
    if (!fromProxy) {
      if (!rec.duration || Math.abs(rec.duration - video.duration) > 0.5) {
        queueSave(item.key, {
          duration: Number.isFinite(video.duration) ? video.duration : null,
          width: video.videoWidth || null,
          height: video.videoHeight || null
        });
      }
      rec.duration = video.duration;
      rec.width = video.videoWidth;
      rec.height = video.videoHeight;
    } else if (!rec.duration && Number.isFinite(video.duration)) {
      rec.duration = video.duration;
    }
    renderMediaChips(item);
    renderFileInfo(item);
  };

  video.onerror = () => {
    if (state.currentKey !== item.key) return;
    if (state.proxy.playingKey === item.key) {
      showUnsupported(item, 'MOV 预览播放失败，可以先用系统播放器打开。');
      return;
    }
    if (item.ext === '.mov') {
      startMovProxy(item, token);
      return;
    }
    showUnsupported(item);
  };

  image.onload = () => {
    recordOf(item.key).width = image.naturalWidth;
    recordOf(item.key).height = image.naturalHeight;
    renderMediaChips(item);
    renderFileInfo(item);
  };
  image.onerror = () => {
    showUnsupported(item);
  };

  $('#btnfallbackOpen').onclick = () => window.api.openMedia(item.path);
  renderMediaChips(item);
}

function renderMediaChips(item) {
  const rec = recordOf(item.key);
  const bits = [];
  if (rec.width && rec.height) bits.push(`<span class="chip"><b>尺寸</b>${rec.width}×${rec.height}</span>`);
  if (rec.duration) bits.push(`<span class="chip"><b>时长</b>${fmtDuration(rec.duration)}</span>`);
  bits.push(`<span class="chip"><b>大小</b>${fmtSize(item.size)}</span>`);
  bits.push(`<span class="chip"><b>格式</b>${item.ext.replace('.', '').toUpperCase()}</span>`);
  if (state.proxy.playingKey === item.key) bits.push('<span class="chip"><b>预览</b>H.264</span>');
  if (rec.sales) bits.push(`<span class="chip"><b>销量</b>${rec.sales} 次</span>`);
  if (rec.income) bits.push(`<span class="chip"><b>收入</b>${fmtMoney(rec.income)}</span>`);
  $('#mediaChips').innerHTML = bits.join('');
}

function updateCounter() {
  const list = filteredItems();
  const index = list.findIndex((it) => it.key === state.currentKey);
  $('#stageCounter').textContent = index >= 0 ? `${index + 1} / ${list.length}` : '';
}

function step(delta) {
  const list = filteredItems();
  if (!list.length) return;
  let idx = list.findIndex((it) => it.key === state.currentKey);
  if (idx < 0) idx = 0;
  idx = (idx + delta + list.length) % list.length;
  selectItem(list[idx].key, { scrollIntoView: true });
}

/* ================================================================== */
/* info panel                                                          */
/* ================================================================== */

const FIELDS = {
  sales: '#fSales',
  income: '#fIncome',
  withdraw: '#fWithdraw',
  vjshi: '#fVjshi',
  xinpianchang: '#fXpc',
  date: '#fDate',
  projectType: '#fType',
  staff: '#fStaff',
  notes: '#fNotes'
};

function renderInfo(item) {
  const inputs = Object.fromEntries(Object.entries(FIELDS).map(([k, sel]) => [k, $(sel)]));
  const enabled = !!item;
  Object.values(inputs).forEach((el) => (el.disabled = !enabled));
  $('#fKeywordInput').disabled = !enabled;
  $('#btnEditKeywords').disabled = !enabled;
  $('#info').classList.toggle('no-selection', !enabled);
  const fileCard = $('#fileInfo').closest('.card');
  if (fileCard) fileCard.classList.toggle('hidden', !enabled);

  if (!item) {
    $('#infoName').textContent = '未选择素材';
    $('#infoSub').textContent = '从左侧选择一个文件';
    Object.values(inputs).forEach((el) => (el.value = ''));
    $('#keywordChips').innerHTML = '';
    $('#fKeywordInput').value = '';
    $('#btnEditKeywords').textContent = '编辑';
    $('#fileInfo').innerHTML = '';
    return;
  }

  const rec = recordOf(item.key);
  $('#infoName').textContent = item.name;
  $('#infoName').title = item.name;
  $('#infoSub').textContent = `${item.type === 'video' ? '视频' : '图片'} · ${item.relDir || '根目录'}`;
  $('#infoScroll').scrollTop = 0;

  inputs.sales.value = rec.sales ?? '';
  inputs.income.value = rec.income ?? '';
  inputs.withdraw.value = rec.withdraw ?? '';
  inputs.vjshi.value = rec.vjshi || '';
  inputs.xinpianchang.value = rec.xinpianchang || '';
  inputs.date.value = normalizeDateInput(rec.date) || normalizeDateInput(item.date);
  inputs.projectType.value = rec.projectType || '';
  inputs.staff.value = rec.staff || '';
  inputs.notes.value = rec.notes || '';
  $('#fKeywordInput').value = '';

  renderTypeOptions(rec.projectType);
  renderStaffOptions(rec.staff);
  renderKeywordChips();

  renderFileInfo(item);
}

function normalizeDateInput(value) {
  if (!value) return '';
  const m = /^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})/.exec(String(value));
  if (!m) return '';
  return `${m[1]}-${String(m[2]).padStart(2, '0')}-${String(m[3]).padStart(2, '0')}`;
}

function renderTypeOptions(current) {
  const select = $('#fType');
  const types = state.settings.projectTypes || [];
  const options = ['<option value="">未分类</option>']
    .concat(types.map((t) => `<option value="${escapeHtml(t)}">${escapeHtml(t)}</option>`));
  if (current && !types.includes(current)) {
    options.push(`<option value="${escapeHtml(current)}">${escapeHtml(current)}</option>`);
  }
  select.innerHTML = options.join('');
  select.value = current || '';
}

function renderStaffOptions(current) {
  const list = $('#staffList');
  const staff = state.settings.staff || [];
  list.innerHTML = staff.map((s) => `<option value="${escapeHtml(s)}"></option>`).join('');
  $('#fStaff').value = current || '';
}

function renderKeywordChips() {
  const rec = state.currentKey ? state.records[state.currentKey] : null;
  const host = $('#keywordChips');
  const edit = $('#btnEditKeywords');
  if (!rec) {
    host.innerHTML = '';
    if (edit) {
      edit.textContent = '编辑';
      edit.title = '编辑关键词';
      edit.classList.remove('kw-empty');
    }
    return;
  }
  const list = normalizeKeywords(rec.keywords);
  const stats = keywordLimitState(list);
  host.innerHTML = list
    .map(
      (kw, i) =>
        `<span class="kw-chip">${escapeHtml(kw)}<button data-kw-index="${i}" title="移除">×</button></span>`
    )
    .join('');
  if (edit) {
    edit.textContent = '编辑';
    edit.classList.remove('kw-empty');
    edit.title = `编辑关键词（${stats.count}/${KW_MAX_COUNT} 组，${stats.length}/${KW_MAX_CHARS} 字）`;
  }
}

function renderFileInfo(item) {
  const rec = item ? recordOf(item.key) : null;
  const host = $('#fileInfo');
  if (!item || !rec) {
    host.innerHTML = '';
    return;
  }
  const rows = [
    ['路径', item.path],
    ['大小', fmtSize(item.size)],
    ['修改时间', new Date(item.mtime).toLocaleString('zh-CN')],
    ['分辨率', rec.width && rec.height ? `${rec.width}×${rec.height}` : '—'],
    ['时长', rec.duration ? fmtDuration(rec.duration) : '—']
  ];
  host.innerHTML = rows
    .map(([k, v]) => `<dt>${k}</dt><dd title="${escapeHtml(v)}">${escapeHtml(v)}</dd>`)
    .join('');
}

/* ================================================================== */
/* keyword editor                                                      */
/* ================================================================== */

let kwEditKey = null;

function updateKeywordDialogStats() {
  const stats = keywordLimitState($('#kwText').value);
  $('#kwStats').textContent = `${stats.count} / ${KW_MAX_COUNT} 组 · ${stats.length} / ${KW_MAX_CHARS} 字`;
  $('#kwSave').disabled = !stats.valid;
  $('#kwWarn').textContent = stats.overCount
    ? `超出 ${stats.count - KW_MAX_COUNT} 组，请删减`
    : stats.overLength
      ? `超出 ${stats.length - KW_MAX_CHARS} 字，请删减`
      : '';
}

function openKeywordEditor(key) {
  if (!key) return;
  const rec = recordOf(key);
  kwEditKey = key;
  $('#kwText').value = keywordText(rec.keywords);
  updateKeywordDialogStats();
  const dialog = $('#keywordDialog');
  if (!dialog.open) dialog.showModal();
  setTimeout(() => {
    if (!dialog.open) return;
    $('#kwText').focus();
    $('#kwText').select();
  }, 30);
}

/* ================================================================== */
/* saving                                                             */
/* ================================================================== */

function queueSave(key, patch) {
  if (!key) return;
  const merged = state.saving.get(key) || {};
  state.saving.set(key, { ...merged, ...patch });
  clearTimeout(state.saveTimer);
  state.saveTimer = setTimeout(flushSave, 420);
}

async function flushSave() {
  if (!state.saving.size) return;
  clearTimeout(state.saveTimer);
  const entries = [...state.saving.entries()];
  state.saving.clear();
  for (const [key, patch] of entries) {
    try {
      const rec = await window.api.saveRecord(key, patch);
      if (rec) state.records[key] = rec;
    } catch (err) {
      toast(`保存失败：${err.message}`);
    }
  }
  markSaved();
  updateStats();
  if (state.view === 'table') updateTableFoot();
  scheduleSidecarWrite();
}

function markSaved() {
  const el = $('#saveState');
  el.textContent = `已保存 ${new Date().toLocaleTimeString('zh-CN', { hour12: false })}`;
  el.classList.add('show');
  clearTimeout(markSaved.timer);
  markSaved.timer = setTimeout(() => el.classList.remove('show'), 1800);
}

/* ================================================================== */
/* info panel events                                                   */
/* ================================================================== */

function bindInfoEvents() {
  const map = [
    ['fSales', 'sales', 'number'],
    ['fIncome', 'income', 'number'],
    ['fWithdraw', 'withdraw', 'number'],
    ['fVjshi', 'vjshi', 'text'],
    ['fXpc', 'xinpianchang', 'text'],
    ['fDate', 'date', 'text'],
    ['fType', 'projectType', 'text'],
    ['fStaff', 'staff', 'text'],
    ['fNotes', 'notes', 'text']
  ];
  for (const [id, field, kind] of map) {
    const el = document.getElementById(id);
    const handler = () => {
      if (!state.currentKey) return;
      let value = el.value;
      if (kind === 'number') value = value === '' ? null : Number(value);
      state.records[state.currentKey][field] = value;
      queueSave(state.currentKey, { [field]: value });
      if (field === 'date' || field === 'projectType' || field === 'staff') refreshListRow();
      if (field === 'sales' || field === 'income') renderMediaChips(state.itemByKey.get(state.currentKey));
    };
    el.addEventListener('input', handler);
    el.addEventListener('change', handler);
  }

  $('#fKeywordInput').addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ',') return;
    e.preventDefault();
    const value = e.target.value.trim();
    if (!value || !state.currentKey) return;
    const rec = state.records[state.currentKey];
    const merged = normalizeKeywords([...(rec.keywords || []), ...splitKeywords(value)]);
    const stats = keywordLimitState(merged);
    if (!stats.valid) {
      toast(`关键词最多 ${KW_MAX_COUNT} 组、${KW_MAX_CHARS} 字，请点「编辑」整理`);
      return;
    }
    e.target.value = '';
    applyKeywords(state.currentKey, merged);
  });

  $('#btnEditKeywords').addEventListener('click', () => {
    if (state.currentKey) openKeywordEditor(state.currentKey);
  });

  $('#keywordChips').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-kw-index]');
    if (!btn) {
      if (state.currentKey) openKeywordEditor(state.currentKey);
      return;
    }
    if (!state.currentKey) return;
    const rec = state.records[state.currentKey];
    const list = normalizeKeywords(rec.keywords);
    applyKeywords(
      state.currentKey,
      list.filter((_, i) => i !== Number(btn.dataset.kwIndex))
    );
  });

  $('#kwText').addEventListener('input', updateKeywordDialogStats);
  $('#kwText').addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      $('#keywordForm').requestSubmit();
    }
  });
  $('#kwCancel').addEventListener('click', () => $('#keywordDialog').close());
  $('#keywordForm').addEventListener('submit', (e) => {
    e.preventDefault();
    if (!kwEditKey) return;
    const stats = keywordLimitState($('#kwText').value);
    if (!stats.valid) {
      updateKeywordDialogStats();
      return;
    }
    const key = kwEditKey;
    applyKeywords(key, stats.list);
    $('#keywordDialog').close();
    toast(stats.count ? `关键词已更新（${stats.count} 组）` : '关键词已清空');
  });
  $('#keywordDialog').addEventListener('close', () => {
    kwEditKey = null;
  });

  $$('#info [data-open]').forEach((btn) => {
    btn.title = '在右侧内嵌网页打开（右键：用系统浏览器打开）';
    const open = (external) => {
      const rec = state.records[state.currentKey];
      if (!rec) return;
      const url = btn.dataset.open === 'vjshi' ? rec.vjshi : rec.xinpianchang;
      if (!url) return toast('还没有填这个平台的链接');
      if (external) window.api.openExternal(url);
      else openInPanel(url);
    };
    btn.addEventListener('click', () => open(false));
    btn.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      open(true);
    });
  });

  $$('#info [data-copy]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const rec = state.records[state.currentKey];
      if (!rec) return;
      const url = btn.dataset.copy === 'vjshi' ? rec.vjshi : rec.xinpianchang;
      if (!url) return toast('还没有填这个平台的链接');
      await window.api.copy(url);
      toast('链接已复制');
    });
  });

  $('#btnCopyKeywords').addEventListener('click', async () => {
    if (!state.currentKey) return;
    const rec = state.records[state.currentKey];
    const text = keywordText(rec.keywords);
    if (!text) return toast('还没有关键词');
    await window.api.copy(text);
    toast('关键词已复制');
  });

  $('#btnCopyName').addEventListener('click', async () => {
    const item = state.itemByKey.get(state.currentKey);
    if (!item) return;
    await window.api.copy(item.name);
    toast('文件名已复制');
  });

  $('#btnReveal').addEventListener('click', () => revealCurrent());
  $('#btnRevealStage').addEventListener('click', () => revealCurrent());
  $('#btnOpenMedia').addEventListener('click', () => {
    const item = state.itemByKey.get(state.currentKey);
    if (!item) return;
    window.api.openMedia(item.path);
  });

  $('#btnDeleteRecord').addEventListener('click', async () => {
    const key = state.currentKey;
    if (!key) return;
    const rec = state.records[key] || {};
    const name = rec.name || (state.itemByKey.get(key) || {}).name || key;
    if (!window.confirm(`删除「${name}」的台账记录？\n只删除这里的数据，不会删除本地文件。`)) return;
    const relPath = recordRelPath(rec);
    try {
      await window.api.deleteRecord(key);
      delete state.records[key];
      clearSelection();
      renderFileList();
      renderTable();
      updateStats();
      await writeSidecarNow({ remove: relPath ? [relPath] : [] });
      toast('记录已删除（本地文件未动）');
    } catch (err) {
      toast(`删除失败：${err.message}`);
    }
  });
  $('#btnCopyPath').addEventListener('click', async () => {
    const item = state.itemByKey.get(state.currentKey);
    if (!item) return;
    await window.api.copy(item.path);
    toast('路径已复制');
  });

  $('#btnPlatformBackend').addEventListener('click', () => openWebPanel());
}

function revealCurrent() {
  const item = state.itemByKey.get(state.currentKey);
  if (item) window.api.showItem(item.path);
}

function applyKeywords(key, value) {
  if (!key) return [];
  const list = normalizeKeywords(value);
  const rec = recordOf(key);
  rec.keywords = list;
  queueSave(key, { keywords: list });
  if (state.currentKey === key) renderKeywordChips();
  if (state.view === 'table') renderTable();
  else refreshTableKeyword(key);
  refreshListRow();
  updateStats();
  return list;
}

function refreshTableKeyword(key) {
  const btn = document.querySelector(
    `#ledgerBody .cell-kw[data-kw-edit="${CSS.escape(key)}"]`
  );
  if (!btn) return;
  const text = keywordText((state.records[key] || {}).keywords);
  btn.textContent = text || '点击添加';
  btn.classList.toggle('is-empty', !text);
  btn.title = text ? `点击编辑关键词：${text}` : '点击添加关键词';
}

function refreshListRow() {
  const key = state.currentKey;
  if (!key) return;
  const row = document.querySelector(`#filelist .file-item[data-key="${CSS.escape(key)}"]`);
  if (!row) return;
  const rec = state.records[key] || {};
  const item = state.itemByKey.get(key);
  const firstKeyword = normalizeKeywords(rec.keywords)[0];
  const metaBits = [
    rec.projectType || (item && item.type === 'video' ? '视频' : '图片'),
    rec.staff,
    rec.sales ? `${rec.sales} 次` : '',
    firstKeyword ? `#${firstKeyword}` : ''
  ].filter(Boolean);
  row.querySelector('.file-meta').innerHTML = metaBits
    .map((b) => `<span>${escapeHtml(b)}</span>`)
    .join('<span class="muted">·</span>');
}

/* ================================================================== */
/* table view                                                          */
/* ================================================================== */

function allRecords() {
  return Object.values(state.records).filter((r) => r && r.key);
}

function assetRecords() {
  return allRecords().filter(
    (r) => normalizeKeywords(r.keywords).length > 0 || String(r.key || '').startsWith('manual-')
  );
}

function tableRows() {
  const q = state.filter.trim().toLowerCase();
  let rows = assetRecords();
  if (q) {
    rows = rows.filter((r) => {
      const hay = [
        r.name, r.projectType, keywordText(r.keywords), r.staff, r.notes, r.vjshi, r.xinpianchang, r.date
      ].filter(Boolean).join(' ').toLowerCase();
      return q.split(/\s+/).every((w) => hay.includes(w));
    });
  }
  const { by, dir } = state.tableSort;
  const mult = dir === 'asc' ? 1 : -1;
  rows.sort((a, b) => {
    if (by === 'sales' || by === 'income' || by === 'withdraw') {
      return ((Number(a[by] || 0) - Number(b[by] || 0)) || 0) * mult;
    }
    if (by === 'date') return String(a.date || '').localeCompare(String(b.date || '')) * mult;
    if (by === 'projectType') return String(a.projectType || '').localeCompare(String(b.projectType || ''), 'zh-CN') * mult;
    return String(a.name || '').localeCompare(String(b.name || ''), 'zh-CN', { numeric: true }) * mult;
  });
  return rows;
}

function renderTable() {
  const body = $('#ledgerBody');
  const allRows = tableRows();
  const rows = allRows.slice(0, state.tableLimit);
  const frag = document.createDocumentFragment();

  for (const rec of rows) {
    const item = state.itemByKey.get(rec.key);
    const path = rec.path || (item && item.path) || '';
    const hasFile = !!path;
    const tr = document.createElement('tr');
    if (!hasFile) tr.className = 'row-missing';
    tr.dataset.key = rec.key;

    const nameCell = hasFile
      ? `<div class="cell-name">
           <span class="dot ok"></span>
           <span class="nm" data-open-file="${escapeHtml(rec.key)}" title="${escapeHtml(path)}">${escapeHtml(rec.name || (item && item.name) || rec.key)}</span>
         </div>`
      : `<div class="cell-name">
           <span class="dot miss"></span>
           <input data-field="name" data-key="${escapeHtml(rec.key)}" value="${escapeHtml(rec.name || '')}" placeholder="输入素材名" />
         </div>`;

    tr.innerHTML = `
      <td><input data-field="date" data-key="${escapeHtml(rec.key)}" value="${normalizeDateInput(rec.date)}" placeholder="2026-07-18" title="${escapeHtml(rec.date || '')}" /></td>
      <td>${nameCell}</td>
      <td><input data-field="projectType" data-key="${escapeHtml(rec.key)}" value="${escapeHtml(rec.projectType || '')}" list="typeList" /></td>
      <td><button class="cell-kw${keywordText(rec.keywords) ? '' : ' is-empty'}" data-kw-edit="${escapeHtml(
        rec.key
      )}" title="点击编辑关键词：${escapeHtml(keywordText(rec.keywords) || '暂无')}">${escapeHtml(
        keywordText(rec.keywords) || '点击添加'
      )}</button></td>
      <td><input data-field="platform" data-key="${escapeHtml(rec.key)}" value="${escapeHtml(rec.vjshi || rec.xinpianchang || '')}" placeholder="粘贴素材页链接" title="${escapeHtml(rec.vjshi || rec.xinpianchang || '')}" /></td>
      <td class="num"><input type="number" data-field="sales" data-key="${escapeHtml(rec.key)}" value="${rec.sales ?? ''}" /></td>
      <td class="num"><input type="number" data-field="income" data-key="${escapeHtml(rec.key)}" value="${rec.income ?? ''}" /></td>
      <td class="num"><input type="number" data-field="withdraw" data-key="${escapeHtml(rec.key)}" value="${rec.withdraw ?? ''}" /></td>
      <td><input data-field="staff" data-key="${escapeHtml(rec.key)}" value="${escapeHtml(rec.staff || '')}" list="staffList" /></td>
      <td><input data-field="notes" data-key="${escapeHtml(rec.key)}" value="${escapeHtml(rec.notes || '')}" /></td>
    `;
    frag.appendChild(tr);
  }

  body.innerHTML = '';
  body.appendChild(frag);

  const headerCells = $$('#ledger th');
  headerCells.forEach((th) => {
    th.classList.toggle('sorted', th.dataset.sort === state.tableSort.by);
  });

  updateTableFoot(allRows);
}

function updateTableFoot(allRows) {
  const rows = allRows || tableRows();
  const shown = Math.min(state.tableLimit, rows.length);
  const sales = rows.reduce((sum, r) => sum + Number(r.sales || 0), 0);
  const income = rows.reduce((sum, r) => sum + Number(r.income || 0), 0);
  const withdraw = rows.reduce((sum, r) => sum + Number(r.withdraw || 0), 0);
  $('#tableSummary').textContent = state.filter ? `筛选后 ${rows.length} 条` : `共 ${rows.length} 条`;
  $('#tableFoot').innerHTML = `
    <span>素材<b>${rows.length}</b></span>
    <span>卖出合计<b>${sales}</b> 次</span>
    <span>收入合计<b>${fmtMoney(income)}</b></span>
    <span>提现合计<b>${withdraw}</b> 次</span>
    <span class="hint">显示 ${shown} / ${rows.length} 条 · 带绿点的行已关联本地文件</span>
    ${rows.length > shown ? `<button class="mini" data-table-more="1">加载更多</button>` : ''}`;
}

/* ================================================================== */
/* web panel                                                           */
/* ================================================================== */

let webviewEl = null;

function platformUrl(tab) {
  const urls = state.settings.platformUrls || {};
  return tab === 'xpc' ? urls.xinpianchang : urls.vjshi;
}

function maxWebWidth() {
  // 左侧栏 + 右侧信息栏 + 至少 300 的播放区
  const infoW = document.getElementById('info').offsetWidth || 384;
  const sideW = document.getElementById('sidebar').offsetWidth || 332;
  return Math.max(260, window.innerWidth - sideW - infoW - 300);
}

function setWebSplit(on, persist = true) {
  const enabled = !!on && state.webOpen;
  state.settings.webSplit = !!on;
  const main = $('#main');
  main.classList.toggle('web-split', enabled);
  const btn = $('#webSplit');
  if (btn) btn.classList.toggle('active', enabled);
  if (enabled) {
    main.classList.remove('web-max');
    $('#webMax').classList.remove('active');
  } else if (state.webOpen) {
    const width = Math.min(state.settings.webPanelWidth || 430, maxWebWidth());
    $('#webpanel').style.width = `${width}px`;
  }
  if (persist) window.api.saveSettings({ webSplit: !!on });
}

function openFloatingWebPanel() {
  let url = ($('#webUrlInput') && $('#webUrlInput').value) || '';
  if (!url) {
    try {
      url = webviewEl ? webviewEl.getURL() : '';
    } catch {
      url = '';
    }
  }
  if (!url) url = platformUrl(state.webTab) || '';
  if (/passport\.|[/?&]login(?:[/?&=]|$)/i.test(url)) url = platformUrl(state.webTab) || url;
  window.api
    .openWebFloat({ url, tab: state.webTab })
    .then(() => closeWebPanel())
    .catch((err) => toast(`打开浮动面板失败：${err.message}`));
}

function hidePanelMenu() {
  $('#panelMenu').classList.add('hidden');
}

function showPanelMenu(x, y) {
  const menu = $('#panelMenu');
  menu.classList.remove('hidden');
  const rect = menu.getBoundingClientRect();
  menu.style.left = `${Math.max(8, Math.min(x, window.innerWidth - rect.width - 8))}px`;
  menu.style.top = `${Math.max(8, Math.min(y, window.innerHeight - rect.height - 8))}px`;
}

function openWebPanel(urlOverride) {
  state.webOpen = true;
  if (state.view === 'table') switchView('player');
  $('#main').classList.add('web-open');
  $('#webpanel').classList.remove('hidden');
  $('#webresizer').classList.remove('hidden');
  const width = Math.min(state.settings.webPanelWidth || 430, maxWebWidth());
  state.settings.webPanelWidth = width;
  $('#webpanel').style.width = `${width}px`;
  $('#btnWeb').classList.add('active');
  window.api.saveSettings({ webPanelOpen: true, webPanelWidth: width });
  ensureWebview();
  if (state.settings.webSplit) setWebSplit(true, false);
  else setWebSplit(false, false);
  setWebTab(state.webTab, urlOverride);
}

/**
 * 在内嵌侧栏打开某个平台的素材页 / 后台页。
 * 链接属于哪个平台就切到哪个标签页。
 */
function platformOfUrl(url) {
  const target = String(url || '');
  if (!/^https?:\/\//i.test(target)) return null;
  if (/xinpianchang\.com/i.test(target)) return 'xpc';
  if (/vjshi\.com|guangchang\.com/i.test(target)) return 'vjshi';
  return null;
}

function updateWebSaveButton(siteOverride) {
  const btn = $('#webSaveUrl');
  if (!btn) return;
  const url = ($('#webUrlInput') && $('#webUrlInput').value) || '';
  const site = siteOverride !== undefined ? siteOverride : platformOfUrl(url);
  btn.disabled = !site || !state.currentKey;
}

async function scrapeWebviewKeywords() {
  if (!webviewEl || typeof window.scrapePageKeywords !== 'function') return [];
  try {
    const source = window.scrapePageKeywords.toString();
    const result = await webviewEl.executeJavaScript(`(${source})()`, true);
    return Array.isArray(result) ? result : [];
  } catch {
    return [];
  }
}

function fillPlatformLink(url, keywords = []) {
  const site = platformOfUrl(url);
  if (!site) {
    toast('当前页面不是光厂或新片场的链接');
    return false;
  }
  if (!state.currentKey) {
    toast('先从左侧选择一个素材');
    return false;
  }
  const field = site === 'xpc' ? 'xinpianchang' : 'vjshi';
  const label = site === 'xpc' ? '新片场' : '光厂';
  const rec = recordOf(state.currentKey);
  rec[field] = url;
  queueSave(state.currentKey, { [field]: url });
  const input = field === 'vjshi' ? $('#fVjshi') : $('#fXpc');
  if (input) input.value = url;

  const incoming = normalizeKeywords(Array.isArray(keywords) ? keywords : []);
  let added = 0;
  if (incoming.length) {
    const existing = normalizeKeywords(rec.keywords);
    const merged = normalizeKeywords([...existing, ...incoming]);
    added = Math.max(0, merged.length - existing.length);
    if (added > 0) applyKeywords(state.currentKey, merged);
  }
  toast(
    added > 0
      ? `已填入「${label}」链接，并补充 ${added} 个关键词`
      : `已填入当前素材的「${label}」链接`
  );
  return true;
}

function updateWebUrlBar(url) {
  const target = String(url || '');
  const site = platformOfUrl(target);
  const siteEl = $('#webUrlSite');
  const input = $('#webUrlInput');
  const copy = $('#webCopyUrl');
  const hidden = !target || /^(data|about|devtools|chrome):/i.test(target);

  if (siteEl) {
    siteEl.textContent = site === 'xpc' ? '新片场' : site === 'vjshi' ? '光厂' : '外部网页';
    siteEl.className = `web-url-site${site === 'xpc' ? ' xpc' : site ? '' : ' external'}`;
  }
  if (input) {
    input.value = hidden ? '' : target;
    input.title = hidden ? '当前网页链接' : target;
  }
  if (copy) copy.disabled = hidden;
  updateWebSaveButton(site);
}

function openInPanel(url) {
  let target = String(url || '').trim();
  if (!/^https?:\/\//i.test(target)) {
    if (/^(www\.)?(vjshi\.com|xinpianchang\.com|guangchang\.com)/i.test(target)) {
      target = `https://${target}`;
    } else return toast('这个链接不是有效的网址');
  }
  const tab = platformOfUrl(target) === 'xpc' ? 'xpc' : 'vjshi';
  state.webTab = tab;
  $$('.web-tabs .tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  if (state.webOpen) setWebTab(tab, target);
  else openWebPanel(target);
}

function handleWebOpenUrl(payload) {
  const url = payload && payload.url;
  if (url) openInPanel(url);
}

function updateWebBackButton() {
  const btn = $('#webBack');
  if (!btn) return;
  let canGoBack = false;
  try {
    canGoBack = !!(webviewEl && webviewEl.canGoBack());
  } catch {
    canGoBack = false;
  }
  btn.disabled = !canGoBack;
}

function closeWebPanel() {
  state.webOpen = false;
  $('#webpanel').classList.add('hidden');
  $('#webresizer').classList.add('hidden');
  $('#btnWeb').classList.remove('active');
  $('#main').classList.remove('web-max', 'web-open', 'web-split');
  $('#webSplit').classList.remove('active');
  $('#webMax').classList.remove('active');
  window.api.saveSettings({ webPanelOpen: false });
}

function ensureWebview() {
  if (webviewEl) return webviewEl;
  const wv = document.createElement('webview');
  wv.id = 'webview';
  wv.setAttribute('partition', 'persist:platform');
  wv.setAttribute('allowpopups', '');
  const ua = navigator.userAgent
    .replace(/\sElectron\/[\d.]+/i, '')
    .replace(/\sMediaDesk\/[\d.]+/i, '')
    .replace(/\s素材(?:管理)?工作台\/[\d.]+/i, '');
  wv.setAttribute('useragent', ua);
  const syncWebState = () => {
    updateWebBackButton();
    try {
      updateWebUrlBar(wv.getURL());
    } catch {
      /* ignore */
    }
  };
  wv.addEventListener('did-fail-load', (e) => {
    if (e.errorCode !== -3) toast(`网页加载失败（${e.errorCode}）：${e.errorDescription}`);
    syncWebState();
  });
  wv.addEventListener('did-navigate', syncWebState);
  wv.addEventListener('did-navigate-in-page', syncWebState);
  wv.addEventListener('dom-ready', syncWebState);
  wv.addEventListener('did-stop-loading', syncWebState);
  $('#webviewHost').appendChild(wv);
  webviewEl = wv;
  return wv;
}

function setWebTab(tab, urlOverride) {
  state.webTab = tab;
  window.api.saveSettings({ webTab: tab, webPanelOpen: true });
  $$('.web-tabs .tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  const wv = ensureWebview();
  const url = urlOverride || platformUrl(tab);
  if (url) {
    wv.src = url;
    updateWebUrlBar(url);
  }
  setTimeout(() => {
    updateWebBackButton();
    try {
      updateWebUrlBar(wv.getURL());
    } catch {
      /* ignore */
    }
  }, 350);
}

/* ================================================================== */
/* stats / toast / misc                                                */
/* ================================================================== */

function updateStats() {
  const records = assetRecords();
  const sales = records.reduce((s, r) => s + Number(r.sales || 0), 0);
  const income = records.reduce((s, r) => s + Number(r.income || 0), 0);
  $('#stats').innerHTML = `<span>素材库 <b>${records.length}</b></span><span>卖出 <b>${sales}</b></span><span>收入 <b>${fmtMoney(income)}</b></span>`;
}

let toastTimer = null;
function toast(message) {
  const el = $('#toast');
  el.textContent = message;
  el.classList.remove('hidden', 'hide');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.classList.add('hide');
    setTimeout(() => el.classList.add('hidden'), 220);
  }, 2600);
}

function switchView(view) {
  state.view = view;
  $$('#viewSwitch button').forEach((b) => b.classList.toggle('active', b.dataset.view === view));
  const isTable = view === 'table';
  $('#tableview').classList.toggle('hidden', !isTable);
  $('#main').classList.toggle('hidden', isTable);
  if (isTable) renderTable();
  else {
    renderFileList();
    updateStats();
  }
}

function applySettingsToUi() {
  $('#sStaff').value = (state.settings.staff || []).join('，');
  $('#sTypes').value = (state.settings.projectTypes || []).join('，');
  $('#sVj').value = state.settings.platformUrls?.vjshi || '';
  $('#sXpc').value = state.settings.platformUrls?.xinpianchang || '';
  $('#staffList').innerHTML = (state.settings.staff || [])
    .map((s) => `<option value="${escapeHtml(s)}"></option>`)
    .join('');
  const typeList = $('#typeList');
  if (typeList) {
    typeList.innerHTML = (state.settings.projectTypes || [])
      .map((t) => `<option value="${escapeHtml(t)}"></option>`)
      .join('');
  }

  if (state.settings.webPanelOpen) {
    // restore panel after a short delay so the window is laid out
    setTimeout(() => {
      if (state.settings.webPanelOpen) openWebPanel();
    }, 400);
  }
}

/* ================================================================== */
/* events                                                              */
/* ================================================================== */

function bindEvents() {
  $('#btnOpen').addEventListener('click', async () => {
    const dir = await window.api.chooseFolder();
    if (dir) openFolder(dir);
  });

  /* ---------------- 左侧文件夹树 ---------------- */

  $('#fmToggle').addEventListener('click', toggleFileTree);
  bindFileTreeResize();

  const addFolders = async () => {
    const picked = await window.api.chooseFolder({
      multi: true,
      title: '添加素材文件夹（可多选）'
    });
    if (!picked) return;
    const list = Array.isArray(picked) ? picked : [picked];
    if (!list.length) return;
    for (const dir of list) registerLibrary(dir, { save: false });
    window.api
      .saveSettings({ libraries: state.settings.libraries, folders: state.settings.folders })
      .catch(() => {});
    await openFolder(list[0]);
  };

  $('#fmAdd').addEventListener('click', addFolders);
  $('#fmChooseRoot').addEventListener('click', addFolders);

  $('#folderQuick').addEventListener('change', async (e) => {
    const raw = e.target.value;
    if (!raw) {
      renderFolderQuick();
      return;
    }
    const index = raw.indexOf('|');
    if (index < 0) return;
    const kind = raw.slice(0, index);
    const target = raw.slice(index + 1);
    if (!target) return;
    if (kind === 'dir') await fmNavigate(target);
    else await openLibraryFromManager(target);
  });

  $('#fmLibs').addEventListener('click', onFmTreeClick);
  $('#fmRoots').addEventListener('click', onFmTreeClick);
  $('#fmLibs').addEventListener('dblclick', onFmTreeDblClick);
  $('#fmRoots').addEventListener('dblclick', onFmTreeDblClick);

  $('#btnRescan').addEventListener('click', () => {
    if (state.root) openFolder(state.root, { restoreKey: state.currentKey });
  });

  $('#search').addEventListener('input', debounce((e) => {
    state.filter = e.target.value.trim();
    state.listLimit = 120;
    state.tableLimit = 120;
    if (state.view === 'table') renderTable();
    else {
      renderFileList();
      updateCounter();
    }
    renderSearchPop();
  }, 120));

  $('#search').addEventListener('focus', () => {
    if (($('#search').value || '').trim()) renderSearchPop();
  });

  $('#search').addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      hideSearchPop();
      return;
    }
    if (e.key === 'Enter') {
      const first = $('#searchPop .search-hit');
      if (!first) return;
      e.preventDefault();
      openSearchHit(first.dataset.searchKey);
    }
  });

  $('#searchPop').addEventListener('click', (e) => {
    const hit = e.target.closest('[data-search-key]');
    if (!hit) return;
    openSearchHit(hit.dataset.searchKey);
  });

  document.addEventListener('mousedown', (e) => {
    if (!e.target.closest('.searchbox')) hideSearchPop();
  });

  $('#viewSwitch').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-view]');
    if (btn) switchView(btn.dataset.view);
  });

  $('#filelist').addEventListener('click', (e) => {
    if (e.target.closest('[data-load-more]')) {
      state.listLimit += 120;
      renderFileList();
      return;
    }
    const row = e.target.closest('.file-item');
    if (!row) return;
    selectItem(row.dataset.key);
  });

  $('#filelist').addEventListener('dblclick', (e) => {
    if (e.target.closest('[data-load-more]')) return;
    const row = e.target.closest('.file-item');
    if (!row) return;
    e.preventDefault();
    startRenameFile(row.dataset.key);
  });

  $('#dirChips').addEventListener('click', async (e) => {
    const chip = e.target.closest('.dir-chip');
    if (!chip) return;
    const dir = chip.dataset.dir || '';
    const fullPath = joinSubdir(dir);
    if (dir) {
      const token = ++state.fm.navToken;
      await ensureFolderItems(fullPath);
      if (token !== state.fm.navToken) return;
    }
    setSubdir(dir, fullPath);
  });

  $('#scopeRecursive').addEventListener('change', async (e) => {
    const recursive = e.target.checked;
    state.settings.recursiveScope = recursive;
    window.api.saveSettings({ recursiveScope: recursive }).catch(() => {});
    if (state.root) {
      await openFolder(state.root, {
        recursive,
        register: false,
        restoreKey: state.currentKey
      });
    }
  });

  $('#sortBy').addEventListener('change', (e) => {
    state.sortBy = e.target.value;
    state.listLimit = 120;
    renderFileList();
    updateCounter();
  });

  $('#btnPrev').addEventListener('click', () => step(-1));
  $('#btnNext').addEventListener('click', () => step(1));

  $('#player').addEventListener('click', (e) => {
    if (e.target.id === 'player' || e.target.id === 'empty') {
      const video = $('#video');
      if (video.src) {
        if (video.paused) video.play().catch(() => {});
        else video.pause();
      }
    }
  });

  $('#player').addEventListener('dblclick', () => {
    if (!document.fullscreenElement) $('#player').requestFullscreen().catch(() => {});
    else document.exitFullscreen();
  });

  $('#btnFullscreen').addEventListener('click', () => {
    if (!document.fullscreenElement) $('#player').requestFullscreen().catch(() => {});
    else document.exitFullscreen();
  });

  $('#proxySystem').addEventListener('click', () => {
    const item = state.itemByKey.get(state.currentKey);
    if (item) window.api.openMedia(item.path);
  });

  // image zoom
  $('#image').addEventListener('wheel', (e) => {
    e.preventDefault();
    const next = Math.min(8, Math.max(1, state.imageScale * (e.deltaY < 0 ? 1.12 : 0.89)));
    state.imageScale = next;
    $('#image').style.transform = `scale(${next})`;
  }, { passive: false });

  // keyboard
  document.addEventListener('keydown', (e) => {
    const tag = (e.target.tagName || '').toLowerCase();
    const typing = tag === 'input' || tag === 'textarea' || tag === 'select' || e.target.isContentEditable;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      $('#search').focus();
      $('#search').select();
      return;
    }
    if (e.key === 'Escape') {
      if (document.fullscreenElement) return;
      if (state.webOpen) closeWebPanel();
      else if (typing) e.target.blur();
      return;
    }
    if (typing) return;
    if (state.view === 'table') return;
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      step(-1);
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      step(1);
    } else if (e.key === ' ') {
      const video = $('#video');
      if (video.src) {
        e.preventDefault();
        if (video.paused) video.play().catch(() => {});
        else video.pause();
      }
    }
  });

  window.addEventListener('beforeunload', () => {
    flushSave();
    writeSidecarNow();
  });

  // table editing
  $('#ledgerBody').addEventListener('input', (e) => {
    const input = e.target.closest('input[data-field]');
    if (!input) return;
    const { key, field } = input.dataset;
    const rec = state.records[key];
    if (!rec) return;
    let value = input.value;

    if (field === 'platform') {
      const url = String(value || '').trim();
      const patch = url
        ? /xinpianchang\.com/i.test(url)
          ? { xinpianchang: url }
          : { vjshi: url }
        : { vjshi: '', xinpianchang: '' };
      Object.assign(rec, patch);
      queueSave(key, patch);
      updateTableFoot();
      return;
    }

    if (field === 'sales' || field === 'income' || field === 'withdraw') value = value === '' ? null : Number(value);
    rec[field] = value;
    queueSave(key, { [field]: value });
    refreshListRow();
    updateTableFoot();
  });

  $('#ledgerBody').addEventListener('click', async (e) => {
    const kw = e.target.closest('[data-kw-edit]');
    if (kw) {
      openKeywordEditor(kw.dataset.kwEdit);
      return;
    }
    const opener = e.target.closest('[data-open-file]');
    if (!opener) return;
    const key = opener.dataset.openFile;
    if (!state.itemByKey.has(key)) {
      switchView('player');
      await openRecordFile(key);
      return;
    }
    switchView('player');
    selectItem(key, { scrollIntoView: true });
  });

  $$('#ledger th[data-sort]').forEach((th) => {
    th.addEventListener('click', () => {
      const by = th.dataset.sort;
      if (state.tableSort.by === by) {
        state.tableSort.dir = state.tableSort.dir === 'asc' ? 'desc' : 'asc';
      } else {
        state.tableSort = { by, dir: by === 'name' ? 'asc' : 'desc' };
      }
      state.tableLimit = 120;
      renderTable();
    });
  });

  $('#btnTableAdd').addEventListener('click', addManualRow);
  $('#btnNewRecord').addEventListener('click', addManualRow);

  $('#tableFoot').addEventListener('click', (e) => {
    if (!e.target.closest('[data-table-more]')) return;
    state.tableLimit += 120;
    renderTable();
  });

  $('#btnTableExport').addEventListener('click', () => exportFlow());

  $('#btnImport').addEventListener('click', async () => {
    try {
      const res = await window.api.importSheet();
      if (res) applyImportResult(res);
    } catch (err) {
      toast(`导入失败：${err.message}`);
    }
  });

  $('#btnExport').addEventListener('click', (e) => {
    const menu = $('#exportMenu');
    const rect = e.currentTarget.getBoundingClientRect();
    menu.style.left = `${Math.max(10, rect.right - 180)}px`;
    menu.style.top = `${rect.bottom + 6}px`;
    menu.classList.toggle('hidden');
  });

  $('#exportMenu').addEventListener('click', async (e) => {
    const btn = e.target.closest('button[data-format]');
    if (!btn) return;
    $('#exportMenu').classList.add('hidden');
    try {
      const res = await window.api.exportSheet(btn.dataset.format);
      if (res) toast(`已导出台账：${res.path}`);
    } catch (err) {
      toast(`导出失败：${err.message}`);
    }
  });

  document.addEventListener('click', (e) => {
    if (!e.target.closest('#exportMenu') && !e.target.closest('#btnExport')) {
      $('#exportMenu').classList.add('hidden');
    }
  });

  $('#btnWeb').addEventListener('click', () => {
    if (state.webOpen) closeWebPanel();
    else openWebPanel();
  });
  $('#webClose').addEventListener('click', closeWebPanel);
  $('#webSplit').addEventListener('click', () => {
    setWebSplit(!state.settings.webSplit);
  });
  $('#webMax').addEventListener('click', () => {
    const on = $('#main').classList.toggle('web-max');
    if (on) setWebSplit(false);
    $('#webMax').classList.toggle('active', on);
  });
  $('#webReload').addEventListener('click', () => {
    if (webviewEl) webviewEl.reload();
  });
  $('#webBack').addEventListener('click', () => {
    if (!webviewEl) return;
    try {
      if (webviewEl.canGoBack()) webviewEl.goBack();
    } catch {
      /* ignore */
    }
  });
  $('#webCopyUrl').addEventListener('click', async () => {
    const url = $('#webUrlInput').value;
    if (!url) return;
    await window.api.copy(url);
    toast('网页链接已复制');
  });
  $('#webSaveUrl').addEventListener('click', async () => {
    const btn = $('#webSaveUrl');
    if (btn.disabled) return;
    btn.disabled = true;
    const url = $('#webUrlInput').value;
    const keywords = await scrapeWebviewKeywords();
    fillPlatformLink(url, keywords);
    updateWebSaveButton();
  });
  $('#webFloat').addEventListener('click', () => openFloatingWebPanel());
  $('#webpanel').addEventListener('contextmenu', (e) => {
    if (!e.target.closest('.web-head')) return;
    e.preventDefault();
    showPanelMenu(e.clientX, e.clientY);
  });
  $('#panelMenu').addEventListener('click', (e) => {
    const item = e.target.closest('[data-panel]');
    if (!item) return;
    hidePanelMenu();
    if (item.dataset.panel === 'float') openFloatingWebPanel();
    else if (item.dataset.panel === 'close') closeWebPanel();
  });
  document.addEventListener('mousedown', (e) => {
    if (!e.target.closest('#panelMenu') && !e.target.closest('.web-head')) hidePanelMenu();
  });
  $('#webExternal').addEventListener('click', () => {
    let url = '';
    try {
      url = webviewEl ? webviewEl.getURL() : '';
    } catch {
      url = '';
    }
    if (!url) url = platformUrl(state.webTab);
    if (url) window.api.openExternal(url);
  });
  $$('.web-tabs .tab').forEach((tab) => {
    tab.addEventListener('click', () => setWebTab(tab.dataset.tab));
  });

  // settings
  $('#btnSettings').addEventListener('click', () => {
    applySettingsToUi();
    $('#sidecarHint').textContent = state.root
      ? `当前文件夹：${state.root}${pathSep()}${'.mediadesk.json'}（隐藏文件）`
      : '打开素材文件夹后会自动生成 .mediadesk.json';
    const dialog = $('#settingsDialog');
    if (!dialog.open) dialog.showModal();
  });
  $('#btnSettingsCancel').addEventListener('click', () => $('#settingsDialog').close());
  $('#btnOpenData').addEventListener('click', () => window.api.openDataFolder());
  $('#btnWriteSidecar').addEventListener('click', async () => {
    if (!state.root) return toast('还没有打开素材文件夹');
    flushSave();
    const res = await writeSidecarNow();
    if (res) toast(`已写入 ${res.count} 条标记：${res.file}`);
  });
  $('#settingsDialog').addEventListener('close', saveSettingsFromDialog);

  // export menu hide on scroll
  $('#filelist').addEventListener('scroll', () => $('#exportMenu').classList.add('hidden'));

  // drag & drop
  let dragDepth = 0;
  window.addEventListener('dragenter', (e) => {
    e.preventDefault();
    dragDepth++;
    document.body.classList.add('dragging');
  });
  window.addEventListener('dragleave', (e) => {
    e.preventDefault();
    dragDepth = Math.max(0, dragDepth - 1);
    if (!dragDepth) document.body.classList.remove('dragging');
  });
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('drop', async (e) => {
    e.preventDefault();
    dragDepth = 0;
    document.body.classList.remove('dragging');
    const file = e.dataTransfer.files && e.dataTransfer.files[0];
    if (!file) return;
    const p = window.api.pathForFile(file);
    if (!p) return;
    if (/\.(xlsx|xls|csv)$/i.test(p)) {
      try {
        const res = await window.api.importPath(p);
        if (res) applyImportResult(res);
      } catch (err) {
        toast(`导入失败：${err.message}`);
      }
      return;
    }
    if (MEDIA_VIDEO.test(p) || MEDIA_IMAGE.test(p)) {
      const dir = p.replace(/[\\/][^\\/]+$/, '');
      await openFolder(dir);
      const name = p.split(/[\\/]/).pop();
      const key = normalizeKey(name);
      if (state.itemByKey.has(key)) selectItem(key, { scrollIntoView: true });
    } else {
      openFolder(p);
    }
  });

  // web panel resize
  const resizer = $('#webresizer');
  window.addEventListener(
    'resize',
    debounce(() => {
      if (!state.webOpen || $('#main').classList.contains('web-max')) return;
      if ($('#main').classList.contains('web-split')) return;
      const max = maxWebWidth();
      if ($('#webpanel').getBoundingClientRect().width > max) {
        $('#webpanel').style.width = `${max}px`;
        state.settings.webPanelWidth = max;
        window.api.saveSettings({ webPanelWidth: max });
      }
    }, 180)
  );
  resizer.addEventListener('mousedown', (e) => {
    e.preventDefault();
    const startX = e.clientX;
    const startWidth = $('#webpanel').getBoundingClientRect().width;
    const onMove = (ev) => {
      const width = Math.min(maxWebWidth(), Math.max(300, startWidth + (startX - ev.clientX)));
      $('#webpanel').style.width = `${width}px`;
      state.settings.webPanelWidth = width;
    };
    const onUp = () => {
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
      window.api.saveSettings({ webPanelWidth: state.settings.webPanelWidth });
    };
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
  });
}

function applyImportResult(res) {
  state.records = res.records || state.records;
  const parts = [`导入完成：${res.total} 行`, `新增 ${res.created}`, `更新 ${res.updated}`];
  if (res.skipped) parts.push(`跳过 ${res.skipped}`);
  toast(parts.join(' · '));
  state.tableLimit = 120;
  if (state.view === 'table') renderTable();
  else renderFileList();
  updateStats();
  if (state.currentKey && state.itemByKey.get(state.currentKey)) {
    renderInfo(state.itemByKey.get(state.currentKey));
  }
  scheduleSidecarWrite(400);
}

function addManualRow() {  const key = `manual-${Date.now()}`;
  state.records[key] = {
    key,
    name: '',
    path: '',
    date: new Date().toISOString().slice(0, 10),
    projectType: '',
    keywords: [],
    vjshi: '',
    xinpianchang: '',
    sales: null,
    income: null,
    withdraw: null,
    staff: '',
    notes: '',
    createdAt: Date.now(),
    updatedAt: Date.now()
  };
  window.api.saveRecord(key, state.records[key]);
  switchView('table');
  renderTable();
  updateStats();
  const row = document.querySelector(`#ledgerBody tr[data-key="${CSS.escape(key)}"]`);
  if (row) {
    row.scrollIntoView({ block: 'nearest' });
    const input = row.querySelector('input[data-field="name"]');
    if (input) input.focus();
  }
}

function saveSettingsFromDialog() {
  const staff = splitKw($('#sStaff').value);
  const types = splitKw($('#sTypes').value);
  const vjshi = $('#sVj').value.trim();
  const xpc = $('#sXpc').value.trim();
  state.settings.staff = staff;
  state.settings.projectTypes = types;
  state.settings.platformUrls = { vjshi, xinpianchang: xpc };
  window.api.saveSettings({
    staff,
    projectTypes: types,
    platformUrls: { vjshi, xinpianchang: xpc }
  });
  renderTypeOptions(state.currentKey ? (state.records[state.currentKey] || {}).projectType : '');
  if (webviewEl && state.webOpen) {
    const url = platformUrl(state.webTab);
    if (url && webviewEl.getAttribute('src') !== url) webviewEl.src = url;
  }
  toast('设置已保存');
}

async function exportFlow() {
  const res = await window.api.exportSheet('xlsx');
  if (res) toast(`已导出台账：${res.path}`);
}

/* ================================================================== */
/* start                                                               */
/* ================================================================== */

boot();
