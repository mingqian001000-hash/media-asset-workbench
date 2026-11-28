'use strict';

const wv = document.getElementById('wv');
const urlInput = document.getElementById('url');
const siteEl = document.getElementById('site');
const backBtn = document.getElementById('back');
const copyBtn = document.getElementById('copy');
const fillBtn = document.getElementById('fill');
const dockBtn = document.getElementById('dock');
const closeBtn = document.getElementById('close');
const toastEl = document.getElementById('toast');

// 和主窗口内嵌网页保持一致，去掉 Electron 标识，避免平台按内置浏览器拦截/跳登录
wv.setAttribute(
  'useragent',
  navigator.userAgent
    .replace(/\sElectron\/[\d.]+/i, '')
    .replace(/\sMediaDesk\/[\d.]+/i, '')
    .replace(/\s素材(?:管理)?工作台\/[\d.]+/i, '')
);

let currentUrl = '';
let currentTab = 'vjshi';
let platformUrls = {};

let toastTimer = null;
function toast(text) {
  toastEl.textContent = text;
  toastEl.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('show'), 2200);
}

function siteOf(url) {
  if (/xinpianchang\.com/i.test(url)) return 'xpc';
  if (/vjshi\.com|guangchang\.com/i.test(url)) return 'vjshi';
  return null;
}

function isLoginUrl(url) {
  return /passport\.|[/?&]login(?:[/?&=]|$)/i.test(String(url || ''));
}

function updateBack() {
  try {
    backBtn.disabled = !wv.canGoBack();
  } catch {
    backBtn.disabled = true;
  }
}

function updateUrl(url) {
  currentUrl = String(url || '');
  urlInput.value = currentUrl;
  urlInput.title = currentUrl;
  const site = siteOf(currentUrl);
  siteEl.textContent = site === 'xpc' ? '新片场' : site === 'vjshi' ? '光厂' : '外部网页';
  siteEl.className = `site${site === 'xpc' ? ' xpc' : site ? '' : ' external'}`;
  document.title = `${site === 'xpc' ? '新片场' : site === 'vjshi' ? '光厂' : '平台网页'} · 浮动面板`;
  updateBack();
}

function setTab(tab, load = true) {
  currentTab = tab === 'xpc' ? 'xpc' : 'vjshi';
  document.querySelectorAll('.tab').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === currentTab);
  });
  const target = currentTab === 'xpc' ? platformUrls.xinpianchang : platformUrls.vjshi;
  if (load && target) wv.src = target;
}

document.querySelectorAll('.tab').forEach((btn) => {
  btn.addEventListener('click', () => setTab(btn.dataset.tab));
});

wv.addEventListener('did-navigate', (e) => updateUrl(e.url));
wv.addEventListener('did-navigate-in-page', (e) => updateUrl(e.url));
wv.addEventListener('did-stop-loading', updateBack);
wv.addEventListener('dom-ready', () => {
  try {
    updateUrl(wv.getURL());
  } catch {
    /* ignore */
  }
  updateBack();
});

backBtn.addEventListener('click', () => {
  try {
    if (wv.canGoBack()) wv.goBack();
  } catch {
    /* ignore */
  }
});

async function scrapeCurrentPageKeywords() {
  if (typeof window.scrapePageKeywords !== 'function') return [];
  try {
    const source = window.scrapePageKeywords.toString();
    const result = await wv.executeJavaScript(`(${source})()`, true);
    return Array.isArray(result) ? result : [];
  } catch {
    return [];
  }
}

copyBtn.addEventListener('click', async () => {
  if (!/^https?:/i.test(currentUrl)) return toast('当前页面没有可复制的链接');
  await window.api.copy(currentUrl);
  toast('链接已复制');
});

fillBtn.addEventListener('click', async () => {
  if (!siteOf(currentUrl)) return toast('当前页面不是光厂或新片场的链接');
  const keywords = await scrapeCurrentPageKeywords();
  window.api.webFloatFill({ url: currentUrl, keywords });
  toast(keywords.length ? `已发送链接和 ${keywords.length} 个关键词到主窗口` : '已发送到主窗口，请确认已选中素材');
});

dockBtn.addEventListener('click', () => {
  window.api.webFloatDock(/^https?:/i.test(currentUrl) ? currentUrl : '');
});

closeBtn.addEventListener('click', () => window.api.webFloatClose());

let lastInitKey = '';

function applyInit(payload) {
  if (!payload) return;
  const key = `${payload.tab || ''}|${payload.url || ''}`;
  if (key === lastInitKey) return;
  lastInitKey = key;
  platformUrls = payload.platformUrls || {};
  setTab(payload.tab || 'vjshi', false);
  const target = payload.url && !isLoginUrl(payload.url) ? payload.url : '';
  if (target) {
    wv.src = target;
    updateUrl(target);
  } else {
    setTab(payload.tab || 'vjshi', true);
  }
}

window.api.onWebFloatInit(applyInit);
window.api.webFloatReady();

window.api.onWebFloatOpenUrl((payload) => {
  if (payload && payload.url) wv.src = payload.url;
});
