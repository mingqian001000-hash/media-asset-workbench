'use strict';

const fs = require('node:fs');
const fsp = fs.promises;
const path = require('node:path');
const XLSX = require('xlsx');

/* ------------------------------------------------------------------ */
/* helpers                                                             */
/* ------------------------------------------------------------------ */

const HEADER_RULES = [
  { field: 'date', tokens: ['时间', '日期', '上传时间', '发布时间', '创建时间'] },
  { field: 'name', tokens: ['文件名', '文件名称', '名称', '文件'] },
  { field: 'projectType', tokens: ['项目类型', '类型', '分类', '类别'] },
  { field: 'keywords', tokens: ['关键词', '关键字', '标签'] },
  { field: 'link', tokens: ['上传视频网站', '视频网站', '上传平台', '链接', '网址', '地址', '平台'] },
  { field: 'sales', tokens: ['卖出次数', '卖出', '销量', '销售次数', '下载次数', '销售量'] },
  { field: 'income', tokens: ['收入', '收益', '金额', '销售额', '总收入'] },
  { field: 'withdraw', tokens: ['提现次数', '提现'] },
  { field: 'staff', tokens: ['脚本', '策划', '拍摄', '剪辑', '制作', '人员', '作者', '负责人'] },
  { field: 'notes', tokens: ['备注', '说明', '注释'] }
];

function normalizeHeader(text) {
  return String(text ?? '').replace(/\s+/g, '').toLowerCase();
}

function detectColumns(headerRow) {
  const map = {};
  const used = new Set();
  for (const rule of HEADER_RULES) {
    for (let c = 0; c < headerRow.length; c++) {
      if (used.has(c)) continue;
      const h = normalizeHeader(headerRow[c]);
      if (!h) continue;
      if (rule.tokens.some((t) => h.includes(t))) {
        map[rule.field] = c;
        used.add(c);
        break;
      }
    }
  }
  return map;
}

function cleanText(value) {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) return formatDate(value);
  return String(value).replace(/\u00a0/g, ' ').trim();
}

function formatDate(d) {
  // Excel/SheetJS 的日期往返经常出现 23:59:59.999 这样的毫秒级偏移，
  // 贴着午夜的极短误差按最近的一天处理，避免整列日期早一天。
  let t = d.getTime();
  const probe = new Date(t);
  const startOfDay = new Date(probe.getFullYear(), probe.getMonth(), probe.getDate()).getTime();
  const endOfDay = startOfDay + 86400000;
  if (endOfDay - t < 1500) t = endOfDay;
  else if (t - startOfDay < 1500) t = startOfDay;
  const fixed = new Date(t);
  const p = (n) => String(n).padStart(2, '0');
  return `${fixed.getFullYear()}-${p(fixed.getMonth() + 1)}-${p(fixed.getDate())}`;
}

function parseDateValue(value) {
  if (value === null || value === undefined || value === '') return '';
  if (value instanceof Date) return formatDate(value);
  if (typeof value === 'number' && value > 20000 && value < 80000) {
    // Excel serial date (1900 system)
    const ms = Math.round((value - 25569) * 86400 * 1000);
    return formatDate(new Date(ms));
  }
  const text = String(value).trim();
  const m = /^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})/.exec(text);
  if (m) return `${m[1]}-${String(m[2]).padStart(2, '0')}-${String(m[3]).padStart(2, '0')}`;
  return text;
}

function parseNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  const cleaned = String(value)
    .replace(/[￥¥$,\s]/g, '')
    .replace(/元|次|笔|人民币/g, '');
  if (!cleaned) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

function splitKeywords(value) {
  if (Array.isArray(value)) return normalizeKeywords(value.flatMap(splitKeywords));
  return normalizeKeywords(
    String(value ?? '')
      .split(/[\s,，、;；/|]+/)
      .map((s) => s.trim())
      .filter(Boolean)
  );
}

function normalizeKeywords(list) {
  const seen = new Set();
  const out = [];
  for (const item of list || []) {
    const token = String(item ?? '').trim();
    if (!token) continue;
    const key = token.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(token);
  }
  return out;
}

function normalizeKey(name) {
  const base = path.basename(String(name ?? '').trim());
  const noExt = base.replace(/\.[a-z0-9]{1,5}$/i, '');
  return noExt.replace(/\s+/g, ' ').trim().toLowerCase();
}

function decodeTextBuffer(buf) {
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    return buf.slice(3).toString('utf8');
  }
  const utf8 = buf.toString('utf8');
  if (!utf8.includes('\uFFFD')) return utf8;
  try {
    return new TextDecoder('gbk').decode(buf);
  } catch {
    return utf8;
  }
}

function readWorkbook(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.csv') {
    const text = decodeTextBuffer(fs.readFileSync(filePath));
    return XLSX.read(text, { type: 'string', cellDates: true, raw: true });
  }
  return XLSX.readFile(filePath, { cellDates: true });
}

/* ------------------------------------------------------------------ */
/* import                                                              */
/* ------------------------------------------------------------------ */

function importSpreadsheet(filePath, data) {
  const wb = readWorkbook(filePath);
  const sheetName = wb.SheetNames[0];
  if (!sheetName) throw new Error('表格中没有工作表');
  const ws = wb.Sheets[sheetName];
  const rows = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: '', blankrows: false });
  if (!rows.length) throw new Error('表格是空的');

  // locate header row
  let headerRowIndex = 0;
  let columns = {};
  let bestScore = -1;
  for (let r = 0; r < Math.min(10, rows.length); r++) {
    const candidate = detectColumns(rows[r] || []);
    const score = Object.keys(candidate).length;
    if (score > bestScore) {
      bestScore = score;
      headerRowIndex = r;
      columns = candidate;
    }
  }
  if (bestScore < 2 || columns.name === undefined) {
    throw new Error('无法识别表头，请确认表格中包含「文件名」等列');
  }

  const summary = {
    total: 0,
    created: 0,
    updated: 0,
    skipped: 0,
    columns: Object.fromEntries(
      Object.entries(columns).map(([k, v]) => [k, cleanText(rows[headerRowIndex][v])])
    )
  };

  const merge = (record, imported) => {
    for (const [key, value] of Object.entries(imported)) {
      if (value === '' || value === null || value === undefined) continue;
      if (Array.isArray(value) && !value.length) continue;
      if ((key === 'sales' || key === 'income' || key === 'withdraw') && value === null) continue;
      record[key] = value;
    }
  };

  for (let r = headerRowIndex + 1; r < rows.length; r++) {
    const row = rows[r] || [];
    const rawName = cleanText(row[columns.name]);
    if (!rawName) {
      summary.skipped++;
      continue;
    }
    summary.total++;

    const key = normalizeKey(rawName);
    if (!key) {
      summary.skipped++;
      continue;
    }

    let link = columns.link !== undefined ? cleanText(row[columns.link]) : '';
    if (!link || !/^https?:\/\//i.test(link)) {
      // hyperlink target stored on the cell itself
      const cell = ws[XLSX.utils.encode_cell({ r, c: columns.link })];
      const target = cell && cell.l && cell.l.Target;
      if (target) link = target;
    }
    if (link && !/^https?:\/\//i.test(link)) {
      if (/^www\./i.test(link)) link = `https://${link}`;
    }

    const imported = {
      name: path.basename(rawName),
      date: columns.date !== undefined ? parseDateValue(row[columns.date]) : '',
      projectType: columns.projectType !== undefined ? cleanText(row[columns.projectType]) : '',
      keywords: columns.keywords !== undefined ? splitKeywords(row[columns.keywords]) : [],
      staff: columns.staff !== undefined ? cleanText(row[columns.staff]) : '',
      notes: columns.notes !== undefined ? cleanText(row[columns.notes]) : '',
      sales: columns.sales !== undefined ? parseNumber(row[columns.sales]) : null,
      income: columns.income !== undefined ? parseNumber(row[columns.income]) : null,
      withdraw: columns.withdraw !== undefined ? parseNumber(row[columns.withdraw]) : null
    };

    if (link) {
      if (/xinpianchang\.com/i.test(link)) imported.xinpianchang = link;
      else if (/vjshi\.com/i.test(link)) imported.vjshi = link;
      else imported.vjshi = link;
    }

    const existing = data.records[key];
    if (existing) {
      merge(existing, imported);
      existing.updatedAt = Date.now();
      summary.updated++;
    } else {
      data.records[key] = {
        key,
        ...imported,
        path: '',
        vjshi: imported.vjshi || '',
        xinpianchang: imported.xinpianchang || '',
        createdAt: Date.now(),
        updatedAt: Date.now()
      };
      summary.created++;
    }
  }

  summary.sheetName = sheetName;
  return summary;
}

/* ------------------------------------------------------------------ */
/* export                                                              */
/* ------------------------------------------------------------------ */

const EXPORT_HEADERS = ['时间', '文件名', '项目类型', '关键词', '上传视频网站', '卖出次数', '收入', '提现次数', '制作人员', '备注'];

function recordRows(data) {
  const records = Object.values(data.records).filter((r) => {
    const words = Array.isArray(r.keywords) ? r.keywords : String(r.keywords || '').split(/[\s,，、;；]+/);
    return words.some((word) => String(word || '').trim());
  });
  records.sort((a, b) => {
    const da = String(a.date || '');
    const db = String(b.date || '');
    if (da !== db) return db.localeCompare(da);
    return String(a.name || '').localeCompare(String(b.name || ''), 'zh-CN', { numeric: true });
  });
  return records.map((r) => [
    r.date || '',
    r.name || '',
    r.projectType || '',
    Array.isArray(r.keywords) ? r.keywords.join(' ') : r.keywords || '',
    r.vjshi || r.xinpianchang || '',
    r.sales ?? '',
    r.income ?? '',
    r.withdraw ?? '',
    r.staff || '',
    r.notes || ''
  ]);
}

function exportSpreadsheet(filePath, data, format) {
  const rows = recordRows(data);
  const aoa = [EXPORT_HEADERS, ...rows];

  if (format === 'csv') {
    const escape = (v) => {
      const s = String(v ?? '');
      return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const csv = aoa.map((row) => row.map(escape).join(',')).join('\r\n');
    fs.writeFileSync(filePath, `\uFEFF${csv}`, 'utf8');
    return filePath;
  }

  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws['!cols'] = [
    { wch: 12 }, { wch: 34 }, { wch: 10 }, { wch: 26 }, { wch: 42 },
    { wch: 10 }, { wch: 10 }, { wch: 10 }, { wch: 16 }, { wch: 26 }
  ];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, '素材台账');
  XLSX.writeFile(wb, filePath);
  return filePath;
}

module.exports = { importSpreadsheet, exportSpreadsheet, normalizeKey };
