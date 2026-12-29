import { Capacitor } from '@capacitor/core';
import { Filesystem, Directory } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import * as XLSX from 'xlsx';

// الآيفون: التنزيل من تطبيق الشاشة الرئيسية ما يشتغل زين، فنفتح قائمة المشاركة (حفظ في الملفات، واتساب...)
const isIOS = () => /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const MIME = { pdf: 'application/pdf', csv: 'text/csv', json: 'application/json', png: 'image/png', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' };
const toFile = (name, base64) => {
  const bin = atob(base64);
  const arr = new Uint8Array(bin.length);
  for (let k = 0; k < bin.length; k++) arr[k] = bin.charCodeAt(k);
  return new File([arr], name, { type: MIME[name.split('.').pop().toLowerCase()] || 'application/octet-stream' });
};
// يرجع true لو انشارك أو لغاه المستخدم، وfalse لو المشاركة ما تنفع (مثلاً انتهت لمسة المستخدم) فننزّل عادي
async function iosShare(files, title) {
  if (!isIOS() || !navigator.canShare || !navigator.canShare({ files })) return false;
  try { await navigator.share({ files, title }); return true; } catch (e) { return e.name === 'AbortError'; }
}

export async function saveAndShare(filename, base64, title) {
  if (Capacitor.isNativePlatform()) {
    const r = await Filesystem.writeFile({ path: filename, data: base64, directory: Directory.Cache });
    await Share.share({ title: title || filename, files: [r.uri] });
  } else {
    const file = toFile(filename, base64);
    if (await iosShare([file], title || filename)) return;
    const url = URL.createObjectURL(file);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 15000);
  }
}

// نص (UTF-8) إلى base64
export function strToB64(str) {
  const bytes = new TextEncoder().encode(str);
  let s = '';
  for (let k = 0; k < bytes.length; k += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(k, k + 0x8000));
  return btoa(s);
}

export async function saveAndShareMany(files, title) {
  if (Capacitor.isNativePlatform()) {
    const uris = [];
    for (const f of files) {
      const r = await Filesystem.writeFile({ path: f.name, data: f.base64, directory: Directory.Cache });
      uris.push(r.uri);
    }
    await Share.share({ title: title || 'ملصقات', files: uris });
  } else {
    if (await iosShare(files.map((f) => toFile(f.name, f.base64)), title || 'ملصقات')) return;
    for (const f of files) { await saveAndShare(f.name, f.base64, title); await new Promise((r) => setTimeout(r, 250)); }
  }
}

// CSV: نفك الترميز بأنفسنا (UTF-8، أو Windows-1256 من إكسل العربي) — XLSX يقرأه Latin-1 ويكسّر العربي
export function readSheet(buf) {
  const b = new Uint8Array(buf);
  const isExcel = (b[0] === 0x50 && b[1] === 0x4b) || (b[0] === 0xd0 && b[1] === 0xcf); // xlsx (zip) / xls
  if (!isExcel) {
    let csv = new TextDecoder('utf-8').decode(b);
    if (csv.includes('\uFFFD')) csv = new TextDecoder('windows-1256').decode(b);
    const ws = XLSX.read(csv, { type: 'string', raw: true }).Sheets;
    return XLSX.utils.sheet_to_json(ws[Object.keys(ws)[0]], { defval: '' });
  }
  const wb = XLSX.read(b, { type: 'array' });
  const ws = wb.Sheets[wb.SheetNames[0]];
  return XLSX.utils.sheet_to_json(ws, { defval: '' });
}

function sheet(rows) {
  const ws = XLSX.utils.json_to_sheet(rows);
  return ws;
}

export async function exportCount(items, day) {
  const touched = items.filter((i) => i.t || i.counted > 0);
  const untouched = items.filter((i) => !(i.t || i.counted > 0) && i.expected > 0);
  const report = touched.map((i) => ({
    'الصنف': i.name,
    'الكود': i.sku,
    'الكمية في النظام': i.expected,
    'الكمية المعدودة': i.counted,
    'الفرق': i.counted - i.expected,
    'ملاحظة': i.note || '',
  }));
  const notCounted = untouched.map((i) => ({ 'الصنف': i.name, 'الكود': i.sku, 'الكمية في النظام': i.expected }));
  const forSalla = touched.map((i) => ({ 'رمز المنتج sku': i.sku, 'الكمية المتوفرة': i.counted }));
  const wb = XLSX.utils.book_new();
  wb.Workbook = { Views: [{ RTL: true }] };
  XLSX.utils.book_append_sheet(wb, sheet(report.length ? report : [{ 'الصنف': '' }]), 'الفروقات');
  XLSX.utils.book_append_sheet(wb, sheet(notCounted.length ? notCounted : [{ 'الصنف': '' }]), 'غير معدود');
  XLSX.utils.book_append_sheet(wb, sheet(forSalla.length ? forSalla : [{ 'رمز المنتج sku': '' }]), 'كميات للتحديث');
  const b64 = XLSX.write(wb, { type: 'base64', bookType: 'xlsx' });
  const d = day || new Date().toISOString().slice(0, 10);
  await saveAndShare(`guard-count-${d}.xlsx`, b64, 'نتيجة الجرد');
}

// تقرير الشهر بنفس ترتيب ومعادلات القالب الشهري (تقرير الشهر + لوحة التحكم)
export const PAYMENT_GROUPS = ['تابي/تمارا', 'ابل باي', 'مدى', 'تحويل', 'كاش'];
const FEE_RATE = { 'تابي/تمارا': 0.0699, 'ابل باي': 0.022, 'مدى': 0.01 };

export function buildMonthlyReport(rows) {
  const R = 'تقرير الشهر';
  const last = rows.length + 1;
  const money = '#,##0.00';
  const num = (v) => (v == null || v === '' ? null : { t: 'n', v: Number(v), z: money });
  const fx = (f, v, z = money) => ({ t: v === '' ? 's' : 'n', v, f, z });
  const tot = { C: 0, D: 0, E: 0, F: 0, G: 0 };
  const byPay = new Map(PAYMENT_GROUPS.map((p) => [p, { n: 0, C: 0, G: 0 }]));
  const report = [['رقم الطلب', 'طريقة الدفع', 'قيمة الطلب الإجمالية', 'تكلفة الطلب', 'رسوم الدفع', 'رسوم الشحن', 'صافي الربح بعد جميع الرسوم', 'هامش الربح %']];
  rows.forEach((o, i) => {
    const r = i + 2;
    const revenue = Number(o.revenue) || 0;
    const fee = revenue * (FEE_RATE[o.payment] || 0) * 1.15;
    const profit = revenue ? revenue - (Number(o.cost) || 0) - fee - (Number(o.shipping) || 0) : '';
    tot.C += revenue; tot.D += Number(o.cost) || 0; tot.E += fee; tot.F += Number(o.shipping) || 0; tot.G += profit || 0;
    const g = byPay.get(o.payment);
    if (g) { g.n++; g.C += revenue; g.G += profit || 0; }
    report.push([
      /^\d+$/.test(String(o.orderNo)) ? Number(o.orderNo) : o.orderNo,
      PAYMENT_GROUPS.includes(o.payment) ? o.payment : null,
      num(o.revenue), num(o.cost),
      fx(`IF(B${r}="تابي/تمارا",C${r}*6.99%*1.15,IF(B${r}="ابل باي",C${r}*2.2%*1.15,IF(B${r}="مدى",C${r}*1%*1.15,0)))`, fee),
      num(o.shipping),
      fx(`IF(C${r}=0,"",C${r}-D${r}-E${r}-F${r})`, profit),
      fx(`IF(C${r}=0,"",G${r}/C${r})`, profit === '' ? '' : profit / revenue, '0.00%'),
    ]);
  });
  const col = (c) => `${c}2:${c}${last}`;
  const s = last + 3; // صفين فاضيين ثم الملخص، مثل القالب
  report.push([], [], ['ملخص الشهر'],
    ['إجمالي المبيعات', fx(`SUM(${col('C')})`, tot.C)],
    ['إجمالي التكلفة', fx(`SUM(${col('D')})`, tot.D)],
    ['إجمالي رسوم الدفع', fx(`SUM(${col('E')})`, tot.E)],
    ['إجمالي رسوم الشحن', fx(`SUM(${col('F')})`, tot.F)],
    ['إجمالي الأرباح', fx(`SUM(${col('G')})`, tot.G)],
    ['متوسط هامش الربح الإجمالي', fx(`IF(SUM(${col('C')})=0,0,SUM(${col('G')})/SUM(${col('C')}))`, tot.C ? tot.G / tot.C : 0, '0.00%')]);
  const ws = XLSX.utils.aoa_to_sheet(report);
  ws['!cols'] = [24, 16, 22, 18, 16, 14, 24, 16].map((wch) => ({ wch }));
  ws['!merges'] = [{ s: { r: s - 1, c: 0 }, e: { r: s - 1, c: 1 } }];

  const ref = (c, r) => `'${R}'!${c}${r}`;
  const range = (c) => `'${R}'!${col(c)}`;
  const dash = XLSX.utils.aoa_to_sheet([
    ['لوحة تحكم تقرير الشهر'], [],
    ['إجمالي المبيعات', fx(ref('B', s + 1), tot.C)],
    ['إجمالي التكلفة', fx(ref('B', s + 2), tot.D)],
    ['إجمالي الأرباح', fx(ref('B', s + 5), tot.G)],
    ['متوسط هامش الربح', fx(ref('B', s + 6), tot.C ? tot.G / tot.C : 0, '0.00%')],
    [], [],
    ['طريقة الدفع', 'عدد الطلبات', 'إجمالي المبيعات', 'إجمالي الربح'],
    ...PAYMENT_GROUPS.map((p, i) => [p,
      fx(`COUNTIF(${range('B')},A${10 + i})`, byPay.get(p).n, '0'),
      fx(`SUMIF(${range('B')},A${10 + i},${range('C')})`, byPay.get(p).C),
      fx(`SUMIF(${range('B')},A${10 + i},${range('G')})`, byPay.get(p).G)]),
  ]);
  dash['!cols'] = [26, 14, 18, 18].map((wch) => ({ wch }));
  dash['!merges'] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: 7 } }];

  const wb = XLSX.utils.book_new();
  wb.Workbook = { Views: [{ RTL: true }] };
  XLSX.utils.book_append_sheet(wb, ws, R);
  XLSX.utils.book_append_sheet(wb, dash, 'لوحة التحكم');
  return wb;
}

export async function exportMonthlyReport(rows) {
  const b64 = XLSX.write(buildMonthlyReport(rows), { type: 'base64', bookType: 'xlsx' });
  await saveAndShare(`guard-monthly-report-${new Date().toISOString().slice(0, 10)}.xlsx`, b64, 'تقرير الشهر');
}
