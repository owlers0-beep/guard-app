// قراءة فواتير مصوّرة (PDF فيه صور بدون نص) بالتعرّف الضوئي على الحروف، بدون إنترنت.

// كل مبالغ الفاتورة بخانتين عشريتين، والـ OCR أحياناً يضيّع الفاصلة أو يبدّلها،
// فنجرب الرقم كما هو ومقسوم على 100.
function amounts(tok) {
  const d = tok.replace(/\D/g, '');
  if (!d) return [];
  const n = parseInt(d, 10);
  return d.length >= 3 ? [n / 100, n] : [n];
}

const near = (a, b) => Math.abs(a - b) <= Math.max(0.05, b * 0.005);

// سطر صنف: باركود 6 أرقام، الاسم، الكمية، سعر الوحدة، الإجمالي قبل الضريبة ثم AED.
// نختار الكمية والسعر اللي حاصل ضربهم = الإجمالي، عشان أخطاء القراءة ما تمر.
function parseLine(line) {
  const m = line.match(/^[\s|\[(]*(\d{6})\b(.*)$/);
  if (!m) return null;
  const rest = m[2];
  const aed = rest.search(/AED/i);
  if (aed < 0) return null;
  const before = rest.slice(0, aed).replace(/(\d)\s(\d{2})\s*$/, '$1$2');
  const toks = [...before.matchAll(/\d[\d.,]*/g)];
  if (toks.length < 3) return null;
  const totals = amounts(toks[toks.length - 1][0]);
  for (let i = toks.length - 3; i >= 0; i--) {
    for (const q of amounts(toks[i][0])) for (const p of amounts(toks[i + 1][0])) for (const t of totals) {
      if (q > 0 && q <= 100000 && near(q * p, t)) {
        const name = rest.slice(0, toks[i].index).replace(/[|\[\]]/g, ' ').replace(/\s+/g, ' ').trim();
        return { code: m[1], name, need: q, price: p, total: t };
      }
    }
  }
  return null;
}

export function parseInvoiceOcr(text) {
  const lines = [];
  let title = '', untaxed = null;
  for (const raw of text.split('\n')) {
    const tm = raw.match(/(?:Quotation|Invoice)\s*[-#:]*\s*\$?\s*([S5]\d{6})/i);
    if (!title && tm) title = 'S' + tm[1].slice(1);
    const um = raw.match(/Untaxed Amount\s*([\d.,\s]+?)\s*AED/i);
    if (um) untaxed = amounts(um[1])[0];
    const l = parseLine(raw);
    if (l) lines.push(l);
  }
  const sum = Math.round(lines.reduce((a, l) => a + l.total, 0) * 100) / 100;
  return {
    title,
    lines: lines.map(({ code, name, need, price }) => ({ code, name, need, price, got: 0 })),
    // لو مجموع الأسطر يطابق "Untaxed Amount" فكل الأصناف انقرأت
    complete: untaxed !== null && near(sum, untaxed),
  };
}

let workerP;
function worker() {
  if (!workerP) {
    workerP = import('tesseract.js').then(({ createWorker }) => {
      const base = new URL('ocr/', location.href).href;
      return createWorker('eng', 1, { workerPath: base + 'worker.min.js', corePath: base, langPath: base, workerBlobURL: false, cacheMethod: 'none' });
    }).then(async (w) => { await w.setParameters({ tessedit_pageseg_mode: '6' }); return w; });
  }
  return workerP;
}

// يقص الأشرطة السوداء (لقطات شاشة الجوال) لأنها تخرّب تقسيم الصفحة عند القراءة
function cropDark(canvas) {
  const ctx = canvas.getContext('2d');
  const { width: w, height: h } = canvas;
  const px = ctx.getImageData(0, 0, w, h).data;
  const bright = (y) => { let s = 0; for (let x = 0; x < w; x += 8) { const i = (y * w + x) * 4; s += px[i] + px[i + 1] + px[i + 2]; } return s / (3 * Math.ceil(w / 8)) > 110; };
  let top = 0, bottom = h - 1;
  while (top < h && !bright(top)) top++;
  while (bottom > top && !bright(bottom)) bottom--;
  if (top === 0 && bottom === h - 1) return canvas;
  const c = document.createElement('canvas');
  c.width = w; c.height = bottom - top + 1;
  c.getContext('2d').drawImage(canvas, 0, top, w, c.height, 0, 0, w, c.height);
  return c;
}

export async function ocrCanvas(canvas) {
  const { data } = await (await worker()).recognize(cropDark(canvas));
  return data.text;
}
