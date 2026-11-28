'use strict';

const fs = require('node:fs');
const path = require('node:path');

const DEFAULTS = () => ({
  version: 1,
  settings: {
    folders: [],
    libraries: [],
    lastFolder: null,
    fileTreeHeight: 280,
    fileTreeCollapsed: false,
    recursiveScope: false,
    staff: [],
    projectTypes: ['AE模板', '实拍', '三维动画', '平面设计', '其他'],
    platformUrls: {
      vjshi: 'https://www.vjshi.com/seller/manage/video',
      xinpianchang: 'https://stock.xinpianchang.com/manage/list'
    },
    webPanelOpen: false,
    webPanelWidth: 430,
    webSplit: false,
    webFloatBounds: null,
    webTab: 'vjshi',
    sort: { by: 'date', dir: 'desc' },
    windowBounds: null
  },
  records: {}
});

class Store {
  constructor() {
    this.file = null;
    this.data = DEFAULTS();
    this.timer = null;
  }

  init(file) {
    this.file = file;
    try {
      if (fs.existsSync(file)) {
        const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
        const base = DEFAULTS();
        this.data = {
          version: 1,
          settings: { ...base.settings, ...(raw.settings || {}) },
          records: raw.records && typeof raw.records === 'object' ? raw.records : {}
        };
        if (!this.data.settings.platformUrls) {
          this.data.settings.platformUrls = base.settings.platformUrls;
        }
      } else {
        this.data = DEFAULTS();
        this._writeNow();
      }
    } catch (err) {
      console.error('[store] 读取数据文件失败，使用空库：', err.message);
      try {
        if (fs.existsSync(file)) {
          fs.copyFileSync(file, `${file}.broken-${Date.now()}`);
        }
      } catch {}
      this.data = DEFAULTS();
    }
  }

  get() {
    return this.data;
  }

  saveSoon(immediate = false) {
    if (immediate) {
      this.flush();
      return;
    }
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      this._writeNow();
    }, 350);
  }

  flush() {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this._writeNow();
  }

  _writeNow() {
    if (!this.file) return;
    try {
      const tmp = `${this.file}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(this.data), 'utf8');
      fs.renameSync(tmp, this.file);
    } catch (err) {
      console.error('[store] 写入失败：', err.message);
    }
  }
}

module.exports = new Store();
