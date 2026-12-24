import { jsPDF } from 'jspdf';
import JsBarcode from 'jsbarcode';
import logoUrl from './logo.png';

const W_MM = 50, H_MM = 20;
const PX_W = 1181, PX_H = 472; // 600 dpi

let logoP = null;
function loadLogo() {
  if (!logoP) {
    logoP = new Promise((res) => {
      const i = new Image();
      i.onload = () => res(i);
      i.onerror = () => res(null);
      i.src = logoUrl;
    });
  }
  return logoP;
}

// تصميم الملصق: الشعار في الزاوية العليا، الباركود، الكود بحرفه تحته، ثم الاسم
export async function drawLabel(sku, name) {
  await document.fonts.load('48px Elham').catch(() => {}); // الكانفس ما ينتظر الخط لحاله
  const logo = await loadLogo();
  const c = document.createElement('canvas');
  c.width = PX_W;
  c.height = PX_H;
  const g = c.getContext('2d');
  g.fillStyle = '#fff';
  g.fillRect(0, 0, PX_W, PX_H);

  if (logo) {
    const lh = 64;
    const lw = Math.round((logo.width * lh) / logo.height);
    g.drawImage(logo, 95, 30, lw, lh);
  }

  // الباركود: عرض الخط رقم صحيح عشان الحواف تكون حادة
  const probe = document.createElement('canvas');
  JsBarcode(probe, sku, { format: 'CODE128', width: 1, height: 10, displayValue: false, margin: 0 });
  const mods = probe.width;
  const mw = Math.max(2, Math.min(8, Math.floor((PX_W - 80) / mods)));
  const bc = document.createElement('canvas');
  JsBarcode(bc, sku, { format: 'CODE128', width: mw, height: 174, displayValue: false, margin: 0 });
  g.drawImage(bc, Math.round((PX_W - bc.width) / 2), 118);

  // الكود بحرفه تحت الباركود مباشرة
  g.fillStyle = '#000';
  g.textAlign = 'center';
  g.textBaseline = 'top';
  g.direction = 'ltr';
  let fs = 72;
  g.font = `bold ${fs}px Elham, monospace`;
  while (g.measureText(sku).width > PX_W - 100 && fs > 30) {
    fs -= 2;
    g.font = `bold ${fs}px Elham, monospace`;
  }
  g.fillText(sku, PX_W / 2, 300);

  // اسم الصنف: يصغّر أو يُقصّ لو طويل
  g.direction = 'rtl';
  let size = 48;
  const txt = String(name || '');
  g.font = `${size}px Elham, sans-serif`;
  while (g.measureText(txt).width > PX_W - 90 && size > 32) {
    size -= 2;
    g.font = `${size}px Elham, sans-serif`;
  }
  let out = txt;
  while (g.measureText(out).width > PX_W - 90 && out.length > 4) out = out.slice(0, -2).trimEnd();
  if (out !== txt) out += '…';
  g.fillText(out, PX_W / 2, 388);
  return c;
}

// PDF: كل ملصق صفحة بمقاس 50×20 مم (النسخ المتعددة = صفحات مكررة)
export async function buildLabelsPdf(queue) {
  const pdf = new jsPDF({ orientation: 'landscape', unit: 'mm', format: [W_MM, H_MM] });
  let first = true;
  for (const q of queue) {
    const c = await drawLabel(q.sku, q.name);
    const data = c.toDataURL('image/png');
    for (let i = 0; i < q.copies; i++) {
      if (!first) pdf.addPage([W_MM, H_MM], 'landscape');
      first = false;
      pdf.addImage(data, 'PNG', 0, 0, W_MM, H_MM);
    }
  }
  const uri = pdf.output('datauristring');
  return uri.substring(uri.indexOf('base64,') + 7);
}

// صور PNG: صورة لكل صنف بدقة 600 dpi (مقاس الطباعة 50×20 مم)
export async function buildLabelPngs(queue) {
  const out = [];
  for (const q of queue) {
    const c = await drawLabel(q.sku, q.name);
    const b64 = c.toDataURL('image/png').split(',')[1];
    out.push({ name: String(q.sku).replace(/[^a-zA-Z0-9_-]/g, '_') + '.png', base64: setPngDpi(b64, 600) });
  }
  return out;
}

const CRC_T = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_T[(c ^ buf[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

// يكتب دقة الصورة (pHYs) عشان برامج الطباعة تطبعها بمقاسها الحقيقي
export function setPngDpi(b64, dpi) {
  const bin = atob(b64);
  const a = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i);
  const ppm = Math.round(dpi / 0.0254);
  const chunk = new Uint8Array(21);
  const dv = new DataView(chunk.buffer);
  dv.setUint32(0, 9);
  chunk.set([0x70, 0x48, 0x59, 0x73], 4);
  dv.setUint32(8, ppm);
  dv.setUint32(12, ppm);
  chunk[16] = 1;
  dv.setUint32(17, crc32(chunk.subarray(4, 17)));
  const out = new Uint8Array(a.length + 21);
  out.set(a.subarray(0, 33), 0); // توقيع PNG + IHDR
  out.set(chunk, 33);
  out.set(a.subarray(33), 54);
  let s = '';
  for (let i = 0; i < out.length; i += 0x8000) s += String.fromCharCode.apply(null, out.subarray(i, i + 0x8000));
  return btoa(s);
}
