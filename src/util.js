// تطبيع الأكواد ومطابقتها
export const SKU_RE = /^([db])(\d{6})$/;

// d003085 / D003085 / 003085d  ->  d003085
export function normSku(s) {
  s = String(s == null ? '' : s).trim().toLowerCase();
  const m = s.match(/^(\d{6})([db])$/);
  return m ? m[2] + m[1] : s;
}

// رقم الباركود بدون حرف: 6 خانات (مع أصفار على اليسار)، أو الرقم كما هو لو أطول
export function numKey(s) {
  const d = normSku(s).replace(/\D/g, '');
  if (!d) return '';
  return d.length <= 6 ? d.padStart(6, '0') : d;
}

// نتيجة مسح في الجرد: found / ambiguous / new
export function resolveScan(raw, itemMap, numIndex) {
  const code = normSku(raw);
  if (itemMap.has(code)) return { status: 'found', sku: code };
  const n = numKey(code);
  const cands = numIndex.get(n) || [];
  if (cands.length === 1) return { status: 'found', sku: cands[0] };
  if (cands.length > 1) return { status: 'ambiguous', cands, number: n };
  const letter = /^[db]/.test(code) ? code[0] : '';
  return { status: 'new', number: n, letter, raw: String(raw).trim() };
}

// مطابقة مسحة مع بنود طلب/فاتورة. يرجع {index, over} أو null
export function matchLine(raw, lines) {
  const code = normSku(raw);
  const n = numKey(code);
  const scanLetter = /^[db]\d/.test(code) ? code[0] : '';
  const hits = [];
  lines.forEach((l, i) => {
    if (numKey(l.code) !== n) return;
    const lc = normSku(l.code);
    const lineLetter = /^[db]\d/.test(lc) ? lc[0] : '';
    if (scanLetter && lineLetter && scanLetter !== lineLetter) return;
    hits.push(i);
  });
  if (!hits.length) return null;
  const open = hits.find((i) => lines[i].got < lines[i].need);
  if (open !== undefined) return { index: open, over: false };
  return { index: hits[0], over: true };
}

export function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
