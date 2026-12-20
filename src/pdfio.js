import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.min.mjs';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import { ocrCanvas } from './ocr.js';
pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

// يرجع صفحات: [{items:[{str,x,y}], img}]
export async function readPdf(buf, { images = false, ocr = false, onProgress } = {}) {
  const pdf = await pdfjs.getDocument({ data: new Uint8Array(buf) }).promise;
  const pages = [];
  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i);
    const tc = await page.getTextContent();
    const items = tc.items
      .filter((t) => typeof t.str === 'string')
      .map((t) => ({ str: t.str, x: t.transform[4], y: t.transform[5] }));
    let img = null;
    if (images) {
      const vp = page.getViewport({ scale: 1.2 });
      const c = document.createElement('canvas');
      c.width = vp.width;
      c.height = vp.height;
      await page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
      img = c.toDataURL('image/jpeg', 0.6);
    }
    let ocrText = null;
    if (ocr && !items.some((t) => t.str.trim())) {
      // صفحة مصوّرة بدون نص: نرسمها بدقة عالية ونقرأها بالـ OCR
      const vp1 = page.getViewport({ scale: 1 });
      const vp = page.getViewport({ scale: 2200 / vp1.width });
      const c = document.createElement('canvas');
      c.width = vp.width;
      c.height = vp.height;
      await page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
      ocrText = await ocrCanvas(c);
    }
    pages.push({ items, img, ocrText });
    if (onProgress) onProgress(i, pdf.numPages);
  }
  return pages;
}
