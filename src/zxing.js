// قارئ باركود للمتصفحات اللي ما فيها BarcodeDetector (سفاري الآيفون وكروم الكمبيوتر): نفس الواجهة،
// والمحرّك ملف محلي من الموقع نفسه بدل CDN، عشان يشتغل بدون نت
import { BarcodeDetector, prepareZXingModule } from 'barcode-detector/ponyfill';
import wasmUrl from 'zxing-wasm/reader/zxing_reader.wasm?url';

prepareZXingModule({ overrides: { locateFile: (path, prefix) => (path.endsWith('.wasm') ? wasmUrl : prefix + path) } });

export { BarcodeDetector };
