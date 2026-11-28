'use strict';

const { contextBridge, ipcRenderer, webUtils } = require('electron');

let proxyProgressHandler = null;
let webOpenUrlHandler = null;
let floatInitHandler = null;
let floatOpenUrlHandler = null;
let floatFillHandler = null;
let floatDockHandler = null;

contextBridge.exposeInMainWorld('api', {
  bootstrap: () => ipcRenderer.invoke('app:bootstrap'),
  chooseFolder: (options) => ipcRenderer.invoke('folder:choose', options),
  scanFolder: (dir, options) => ipcRenderer.invoke('folder:scan', dir, options),
  subdirs: (dir) => ipcRenderer.invoke('folder:subdirs', dir),
  renameFolder: (dir, name) => ipcRenderer.invoke('folder:rename', dir, name),
  renameFile: (file, name) => ipcRenderer.invoke('file:rename', file, name),
  roots: () => ipcRenderer.invoke('folder:roots'),
  pathInfo: (p) => ipcRenderer.invoke('path:info', p),
  prepareProxy: (p) => ipcRenderer.invoke('video:proxy', p),
  extractThumb: (p) => ipcRenderer.invoke('video:thumb', p),
  onProxyProgress: (callback) => {
    if (proxyProgressHandler) {
      ipcRenderer.removeListener('video:proxy-progress', proxyProgressHandler);
      proxyProgressHandler = null;
    }
    if (typeof callback !== 'function') return;
    proxyProgressHandler = (_event, progress) => callback(progress);
    ipcRenderer.on('video:proxy-progress', proxyProgressHandler);
  },
  offProxyProgress: () => {
    if (!proxyProgressHandler) return;
    ipcRenderer.removeListener('video:proxy-progress', proxyProgressHandler);
    proxyProgressHandler = null;
  },
  onWebOpenUrl: (callback) => {
    if (webOpenUrlHandler) {
      ipcRenderer.removeListener('web:open-url', webOpenUrlHandler);
      webOpenUrlHandler = null;
    }
    if (typeof callback !== 'function') return;
    webOpenUrlHandler = (_event, payload) => callback(payload);
    ipcRenderer.on('web:open-url', webOpenUrlHandler);
  },
  openWebFloat: (payload) => ipcRenderer.invoke('web:floatOpen', payload),
  onWebFloatInit: (callback) => {
    if (floatInitHandler) {
      ipcRenderer.removeListener('float:init', floatInitHandler);
      floatInitHandler = null;
    }
    if (typeof callback !== 'function') return;
    floatInitHandler = (_event, payload) => callback(payload);
    ipcRenderer.on('float:init', floatInitHandler);
  },
  onWebFloatOpenUrl: (callback) => {
    if (floatOpenUrlHandler) {
      ipcRenderer.removeListener('float:open-url', floatOpenUrlHandler);
      floatOpenUrlHandler = null;
    }
    if (typeof callback !== 'function') return;
    floatOpenUrlHandler = (_event, payload) => callback(payload);
    ipcRenderer.on('float:open-url', floatOpenUrlHandler);
  },
  webFloatFill: (payload) => ipcRenderer.send('float:fill', payload),
  webFloatDock: (url) => ipcRenderer.send('float:dock', { url }),
  webFloatClose: () => ipcRenderer.send('float:close'),
  webFloatReady: () => ipcRenderer.send('float:ready'),
  onWebFloatFill: (callback) => {
    if (floatFillHandler) {
      ipcRenderer.removeListener('web:float-fill', floatFillHandler);
      floatFillHandler = null;
    }
    if (typeof callback !== 'function') return;
    floatFillHandler = (_event, payload) => callback(payload);
    ipcRenderer.on('web:float-fill', floatFillHandler);
  },
  onWebFloatDock: (callback) => {
    if (floatDockHandler) {
      ipcRenderer.removeListener('web:float-dock', floatDockHandler);
      floatDockHandler = null;
    }
    if (typeof callback !== 'function') return;
    floatDockHandler = (_event, payload) => callback(payload);
    ipcRenderer.on('web:float-dock', floatDockHandler);
  },
  ensureRecords: (items) => ipcRenderer.invoke('record:ensure', items),
  saveRecord: (key, patch) => ipcRenderer.invoke('record:save', key, patch),
  saveMany: (list) => ipcRenderer.invoke('record:saveMany', list),
  sidecarRead: (root) => ipcRenderer.invoke('sidecar:read', root),
  sidecarWrite: (root, records, options) => ipcRenderer.invoke('sidecar:write', root, records, options),
  deleteRecord: (key) => ipcRenderer.invoke('record:delete', key),
  saveSettings: (patch) => ipcRenderer.invoke('settings:save', patch),
  importSheet: () => ipcRenderer.invoke('sheet:import'),
  importPath: (p) => ipcRenderer.invoke('sheet:importPath', p),
  exportSheet: (format) => ipcRenderer.invoke('sheet:export', format),
  exportTo: (path, format) => ipcRenderer.invoke('sheet:exportWithPath', path, format),
  showItem: (p) => ipcRenderer.invoke('shell:showItem', p),
  openExternal: (u) => ipcRenderer.invoke('shell:openExternal', u),
  openMedia: (p) => ipcRenderer.invoke('shell:openMedia', p),
  openDataFolder: () => ipcRenderer.invoke('shell:openDataFolder'),
  getThumb: (p) => ipcRenderer.invoke('thumb:get', p),
  imageThumb: (p) => ipcRenderer.invoke('thumb:image', p),
  saveThumb: (p, dataUrl) => ipcRenderer.invoke('thumb:save', p, dataUrl),
  copy: (text) => ipcRenderer.invoke('clipboard:copy', text),
  pathForFile: (file) => {
    try {
      return webUtils.getPathForFile(file);
    } catch {
      return '';
    }
  },
  mediaUrl: (p) => `media://local/${encodeURIComponent(p)}`,
  platform: process.platform
});
