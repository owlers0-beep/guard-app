import { jsPDF } from 'jspdf';
import JsBarcode from 'jsbarcode';

const W_MM = 50, H_MM = 20;
const PX_W = 1181, PX_H = 472; // 600 dpi

export function drawLabel(sku, name) {
  const c = document.createElement('canvas');
  c.width = PX_W;
  c.height = PX_H;
  const g = c.getContext('2d');
  g.fillStyle = '#fff';
  g.fillRect(0, 0, PX_W, PX_H);

  const bc = document.createElement('canvas');
  JsBarcode(bc, sku, { format: 'CODE128', width: 6, height: 200, displayValue: false, margin: 0 });
  const maxW = PX_W - 80;
  const scale = Math.min(1, maxW / bc.width);
  const bw = bc.width * scale;
  g.drawImage(bc, (PX_W - bw) / 2, 22, bw, 200);

  g.fillStyle = '#000';
  g.textAlign = 'center';
  g.textBaseline = 'alphabetic';
  g.font = 'bold 74px monospace';
  g.fillText(sku, PX_W / 2, 305);

  let size = 52;
  g.direction = 'rtl';
  const txt = String(name || '');
  g.font = `${size}px sans-serif`;
  while (g.measureText(txt).width > PX_W - 70 && size > 28) {
    size -= 2;
    g.font = `${size}px sans-serif`;
  }
  let out = txt;
  while (g.measureText(out).width > PX_W - 70 && out.length > 3) out = out.slice(0, -2);
  if (out !== txt) out = out.trimEnd() + '…';
  g.fillText(out, PX_W / 2, 420);
  return c;
}

// queue: [{sku,name,copies}]  ->  base64 pdf
export function buildLabelsPdf(queue) {
  const pdf = new jsPDF({ orientation: 'landscape', unit: 'mm', format: [W_MM, H_MM] });
  let first = true;
  for (const q of queue) {
    const c = drawLabel(q.sku, q.name);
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
