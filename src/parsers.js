// قراءة ملف منتجات سلة + قراءة صفحات PDF (طلبات / فواتير). كلها دوال نقية وقابلة للاختبار.
import { normSku } from './util.js';

/* ---------- ملف منتجات سلة ---------- */
export function parseSallaRows(rows) {
  const items = new Map();
  let parentName = '';
  let dupCount = 0;
  for (const r0 of rows) {
    const r = {};
    for (const k in r0) r[String(k).trim()] = r0[k];
    const type = String(r['النوع'] || '').trim();
    const name = String(r['أسم المنتج'] || '').trim();
    if (type === 'منتج') parentName = name;
    const sku = normSku(r['رمز المنتج sku']);
    if (!sku) continue;
    let full = name || parentName;
    if (type === 'خيار') {
      const vals = [];
      for (let i = 1; i <= 10; i++) {
        const v = String(r[`[${i}] القيمة`] || '').trim();
        if (v) vals.push(v);
      }
      if (vals.length) full = (name || parentName) + ' - ' + vals.join(' / ');
    }
    if (!full) full = 'بدون اسم';
    const exp = parseInt(String(r['الكمية المتوفرة'] == null ? '0' : r['الكمية المتوفرة']).replace(/[^\d-]/g, ''), 10) || 0;
    if (items.has(sku)) {
      items.get(sku).expected += exp;
      items.get(sku).dup = true;
      dupCount++;
      continue;
    }
    items.set(sku, { sku, name: full, expected: exp, counted: 0, note: '', dup: false, custom: false, t: false });
  }
  return { items: [...items.values()], dupCount };
}

/* ---------- تجميع عناصر نص PDF في أسطر ---------- */
export function groupRows(items, tol = 4) {
  const its = items
    .filter((i) => i.str && i.str.trim())
    .map((i) => ({ str: i.str.trim(), x: i.x, y: i.y }))
    .sort((a, b) => b.y - a.y);
  const rows = [];
  for (const it of its) {
    const last = rows[rows.length - 1];
    if (last && Math.abs(last.y - it.y) <= tol) last.items.push(it);
    else rows.push({ y: it.y, items: [it] });
  }
  rows.forEach((r) => r.items.sort((a, b) => a.x - b.x));
  return rows;
}

const rtlText = (r) => r.items.slice().reverse().map((i) => i.str).join(' ');
const ltrText = (r) => r.items.map((i) => i.str).join(' ');

/* ---------- صفحة طلب من سلة ---------- */
const SKU_TXT = /(?:^|[^A-Za-z0-9])([db]\d{6}|\d{6}[db])(?![A-Za-z0-9])/i;

export function parseOrderPage(items) {
  const rows = groupRows(items);
  const all = rows.map(ltrText).join('\n');
  const nm = all.match(/#\s*(\d{6,})/) || all.match(/(\d{6,})\s*#/);
  const number = nm ? nm[1] : '';

  let customer = '';
  const hi = rows.findIndex((r) => /مصدر|ةردصم/.test(ltrText(r)));
  if (hi >= 0 && rows[hi + 1]) {
    // بعض الملفات تُقرأ بحروف معكوسة (ترتيب بصري) — نكتشفها من كلمة "مصدرة" المعكوسة
    const visual = /ةردصم/.test(ltrText(rows[hi]));
    customer = visual
      ? ltrText(rows[hi + 1]).split('').reverse().join('').trim()
      : rtlText(rows[hi + 1]).trim();
  }

  const map = new Map();
  for (const r of rows) {
    const t = rtlText(r);
    const m = t.match(SKU_TXT);
    if (!m) continue;
    const after = t.slice(t.indexOf(m[1]) + m[1].length);
    const q = after.match(/^\s*(\d{1,3})(?!\d)/);
    if (!q) continue;
    const code = normSku(m[1]);
    const need = parseInt(q[1], 10);
    if (!need) continue;
    map.set(code, (map.get(code) || 0) + need);
  }
  const lines = [...map.entries()].map(([code, need]) => ({ code, name: '', need, got: 0 }));
  return { number, customer, lines };
}

/* ---------- صفحة فاتورة مورّد ---------- */
export function parseInvoicePage(items) {
  const rows = groupRows(items);
  const lines = [];
  let totalQty = null;
  let title = '';
  let lastY = null;
  for (const r of rows) {
    const text = ltrText(r);
    const words = text.split(/\s+/).filter(Boolean);
    if (!title) {
      const tm = text.match(/(?:Quotation|Invoice|Order)\s*#?\s*([A-Z]*\d+)/i);
      if (tm) title = tm[1];
    }
    if (/^\d{6}$/.test(words[0]) && words.length > 3) {
      // سطر صنف: الباركود، الاسم، الكمية، السعر...
      let qtyIdx = -1, priceIdx = -1;
      for (let i = 1; i < words.length; i++) {
        if (!/^\d{1,5}(\.\d{1,2})?$/.test(words[i])) continue;
        let j = i + 1;
        while (j < words.length && /^units?$/i.test(words[j])) j++;
        if (j < words.length && /^[\d,]+\.\d{2}$/.test(words[j])) { qtyIdx = i; priceIdx = j; break; }
      }
      if (qtyIdx > 0) {
        lines.push({
          code: words[0],
          name: words.slice(1, qtyIdx).join(' '),
          need: parseFloat(words[qtyIdx]),
          price: parseFloat(words[priceIdx].replace(/,/g, '')),
          got: 0,
        });
        lastY = r.y;
        continue;
      }
    }
    // مجموع الكميات في آخر الجدول
    if (!/^\d{6}$/.test(words[0]) && /^\d+(\.\d+)?$/.test(words[0]) && (text.match(/AED/g) || []).length >= 2) {
      totalQty = parseFloat(words[0]);
      lastY = null;
      continue;
    }
    // تكملة اسم الصنف في سطر تحته
    if (lines.length && lastY !== null && lastY - r.y < 30 && !/AED|Total|Untaxed|VAT|Payment|Quotation|Bank|Page|@/i.test(text)) {
      const extra = words.filter((w) => !/^units?$/i.test(w)).join(' ');
      if (extra && !/^[\d.,]+$/.test(extra)) {
        lines[lines.length - 1].name += ' ' + extra;
        lastY = r.y;
      }
    }
  }
  return { title, lines, totalQty };
}

// الاسم بدون مسافات ولا علامات، عشان «Each,» و«Each.» يصيرون واحد
const loose = (s) => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
function editDistance(a, b) {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}
// القراءة بالصور (OCR) تغلط في حرف أو حرفين من نفس الاسم بين صفحة وصفحة
const sameName = (a, b) => a === b || editDistance(a, b) <= Math.max(2, Math.floor(Math.max(a.length, b.length) * 0.15));

// نفس المنتج في أكثر من صفحة (نفس الباركود واسم قريب) يصير سطر واحد بمجموع الكميات.
// الاسم يحمي من باركود انقرأ غلط ووافق منتج ثاني. بدون باركود: لازم نفس الاسم.
// لو اختلف السعر نأخذ المتوسط المرجّح، عشان قيمة الفاتورة تبقى نفسها
export function mergeInvoiceLines(lines) {
  const out = [];
  for (const l of lines) {
    const code = String(l.code || '').trim(), name = loose(l.name);
    const o = out.find((x) => {
      const xc = String(x.code || '').trim();
      return code ? xc === code && sameName(loose(x.name), name) : !xc && loose(x.name) === name;
    });
    if (!o) { out.push({ ...l }); continue; }
    const need = (o.need || 0) + (l.need || 0);
    if (o.price !== l.price && need) o.price = Math.round((((o.price || 0) * (o.need || 0) + (l.price || 0) * (l.need || 0)) / need) * 100) / 100;
    o.need = need;
    o.got = (o.got || 0) + (l.got || 0);
  }
  return out;
}
