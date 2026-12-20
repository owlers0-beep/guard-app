// ينسخ ملفات الـ OCR إلى public/ocr عشان تشتغل بدون إنترنت داخل التطبيق
import { mkdirSync, copyFileSync } from 'fs';
const out = 'public/ocr/';
mkdirSync(out, { recursive: true });
for (const [from, to] of [
  ['node_modules/tesseract.js/dist/worker.min.js', 'worker.min.js'],
  ['node_modules/tesseract.js-core/tesseract-core-lstm.wasm.js', 'tesseract-core-lstm.wasm.js'],
  ['node_modules/tesseract.js-core/tesseract-core-simd-lstm.wasm.js', 'tesseract-core-simd-lstm.wasm.js'],
  ['node_modules/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz', 'eng.traineddata.gz'],
]) copyFileSync(from, out + to);
