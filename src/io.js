import { Capacitor } from '@capacitor/core';
import { Filesystem, Directory } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import * as XLSX from 'xlsx';

export async function saveAndShare(filename, base64, title) {
  if (Capacitor.isNativePlatform()) {
    const r = await Filesystem.writeFile({ path: filename, data: base64, directory: Directory.Cache });
    await Share.share({ title: title || filename, files: [r.uri] });
  } else {
    const bin = atob(base64);
    const arr = new Uint8Array(bin.length);
    for (let k = 0; k < bin.length; k++) arr[k] = bin.charCodeAt(k);
    const url = URL.createObjectURL(new Blob([arr]));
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

export async function exportCount(items) {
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
  const d = new Date().toISOString().slice(0, 10);
  await saveAndShare(`guard-count-${d}.xlsx`, b64, 'نتيجة الجرد');
}
