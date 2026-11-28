/* 从当前平台详情页提取关键词。这个函数会被注入到 webview 页面里执行，
   所以不能引用外面的变量。 */
window.scrapePageKeywords = function scrapePageKeywords() {
  const out = [];
  const seen = new Set();
  const blocked = new Set([
    '光厂',
    'vj师',
    'vjshi',
    '新片场',
    '视频素材',
    '素材网',
    '免费下载',
    '下载',
    '版权'
  ]);

  const clean = (value) =>
    String(value || '')
      .replace(/^[\s"'“”‘’《》【】[\]()（）]+|[\s"'“”‘’《》【】[\]()（）]+$/g, '')
      .replace(/\s+/g, ' ')
      .trim();

  const valid = (word) => {
    if (!word || word.length > 24) return false;
    if (blocked.has(word.toLowerCase())) return false;
    if (/^(https?:|www\.)/i.test(word)) return false;
    if (/^[\d.\-/:]+$/.test(word)) return false;
    if (/[。！？!?；;：:]/.test(word)) return false;
    return true;
  };

  const add = (value) => {
    if (value == null) return;
    if (Array.isArray(value)) {
      value.forEach(add);
      return;
    }
    let text = clean(value);
    if (!text) return;
    let pieces = text.split(/[,，、;；|/]+|\n+/).map(clean).filter(Boolean);
    if (pieces.length <= 1 && text.length <= 160 && text.includes(' ')) {
      pieces = text.split(/\s+/).map(clean).filter(Boolean);
    }
    for (const piece of pieces) {
      if (!valid(piece)) continue;
      const key = piece.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(piece);
    }
  };

  document
    .querySelectorAll('meta[name="keywords" i], meta[property="og:keywords" i], meta[name="tag" i]')
    .forEach((node) => add(node.getAttribute('content')));

  document.querySelectorAll('script[type="application/ld+json"]').forEach((node) => {
    try {
      const data = JSON.parse(node.textContent || '');
      const visit = (value) => {
        if (!value || typeof value !== 'object') return;
        if (Array.isArray(value)) {
          value.forEach(visit);
          return;
        }
        for (const [key, child] of Object.entries(value)) {
          if (/^(keywords?|tags?)$/i.test(key)) add(child);
          else if (child && typeof child === 'object') visit(child);
        }
      };
      visit(data);
    } catch {
      /* ignore invalid JSON-LD */
    }
  });

  const containers = new Set();
  document
    .querySelectorAll(
      '[class*="keyword" i], [class*="tag-list" i], [class*="tags" i], [class*="label-list" i], [class*="topic-list" i]'
    )
    .forEach((node) => containers.add(node));

  for (const container of containers) {
    const nodes = [...container.querySelectorAll('a, span, li')].filter((node) => {
      if (node.children.length) return false;
      return clean(node.textContent).length > 0;
    });
    if (nodes.length < 3) continue;
    const texts = nodes.map((node) => clean(node.textContent)).filter(valid);
    if (texts.length < 3) continue;
    if (texts.reduce((sum, text) => sum + text.length, 0) / texts.length > 18) continue;
    texts.slice(0, 40).forEach(add);
  }

  const labelPattern = /^(关键词|关键字|标签|tags?|keywords?)$/i;
  const labels = [...document.querySelectorAll('body *')].filter(
    (node) => node.children.length === 0 && labelPattern.test(clean(node.textContent))
  );
  for (const label of labels.slice(0, 6)) {
    const parent = label.parentElement;
    if (!parent) continue;
    const text = clean(parent.textContent).replace(labelPattern, '').trim();
    if (!text) continue;
    const pieces = text.split(/[,，、;；|/]+|\n+|\s{2,}/).map(clean).filter(valid);
    if (pieces.length >= 2) pieces.forEach(add);
  }

  return out.slice(0, 30);
};
