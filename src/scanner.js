import { Capacitor } from '@capacitor/core';
import { BarcodeScanner } from '@capacitor-mlkit/barcode-scanning';

let handles = [];
let active = false;

export const isNative = () => Capacitor.isNativePlatform();

export async function startScanner(onCode) {
  if (!isNative()) {
    alert('المسح بالكاميرا يشتغل داخل التطبيق على الجوال فقط.');
    return false;
  }
  const perm = await BarcodeScanner.requestPermissions();
  if (perm.camera !== 'granted' && perm.camera !== 'limited') {
    alert('لازم تسمح للتطبيق باستخدام الكاميرا من إعدادات الجوال.');
    return false;
  }
  const emit = (b) => {
    const v = b && (b.rawValue || b.displayValue);
    if (v) onCode(String(v));
  };
  try {
    handles.push(await BarcodeScanner.addListener('barcodesScanned', (ev) => (ev.barcodes || []).forEach(emit)));
  } catch (e) {}
  try {
    handles.push(await BarcodeScanner.addListener('barcodeScanned', (ev) => emit(ev.barcode || ev)));
  } catch (e) {}
  document.documentElement.classList.add('scanning');
  document.body.classList.add('barcode-scanner-active');
  try {
    await BarcodeScanner.startScan();
  } catch (e) {
    await stopScanner();
    alert('تعذّر تشغيل الكاميرا: ' + (e && e.message ? e.message : e));
    return false;
  }
  active = true;
  return true;
}

export async function stopScanner() {
  document.documentElement.classList.remove('scanning');
  document.body.classList.remove('barcode-scanner-active');
  for (const h of handles) { try { await h.remove(); } catch (e) {} }
  handles = [];
  if (active) {
    active = false;
    try { await BarcodeScanner.stopScan(); } catch (e) {}
  }
}
