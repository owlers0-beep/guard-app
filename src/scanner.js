import { Capacitor } from '@capacitor/core';
import { BarcodeScanner } from '@capacitor-mlkit/barcode-scanning';

let handles = [];
let active = false;
let web = null; // كاميرا نسخة الموقع: { stream, video, timer }

export const isNative = () => Capacitor.isNativePlatform();
// نسخة الموقع تمسح بالكاميرا: BarcodeDetector لو موجود، وإلا قارئ zxing المحلي (سفاري الآيفون)
export const hasWebCamera = () => !isNative() && !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
export const webCameraOn = () => !!web;

async function startWebCamera(onCode) {
  let stream, Detector;
  try {
    Detector = window.BarcodeDetector || (await import('./zxing.js')).BarcodeDetector;
  } catch (e) {
    alert('ما قدرت أحمّل قارئ الباركود. تأكد من النت أول مرة، أو استخدم قارئ USB أو اكتب الكود.');
    return true;
  }
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
  } catch (e) {
    alert('ما قدرت أشغّل الكاميرا (اسمح للموقع باستخدامها من إعدادات المتصفح). تقدر تكتب الكود أو تستخدم قارئ USB.');
    return true;
  }
  const video = document.createElement('video');
  video.className = 'web-cam';
  video.muted = true;
  video.playsInline = true;
  video.setAttribute('playsinline', '');
  video.srcObject = stream;
  document.body.appendChild(video);
  try { await video.play(); } catch (e) {}
  const detector = new Detector();
  web = { stream, video, timer: 0 };
  const tick = async () => {
    if (!web) return;
    try {
      if (video.readyState >= 2) for (const b of await detector.detect(video)) if (b.rawValue) onCode(String(b.rawValue));
    } catch (e) {}
    if (web) web.timer = setTimeout(tick, 150);
  };
  tick();
  return true;
}

export async function startScanner(onCode) {
  if (!isNative()) return hasWebCamera() ? startWebCamera(onCode) : true; // بدون كاميرا: الأكواد تجي من قارئ USB أو من الكتابة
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
  if (web) {
    clearTimeout(web.timer);
    web.stream.getTracks().forEach((t) => t.stop());
    web.video.remove();
    web = null;
  }
  document.documentElement.classList.remove('scanning');
  document.body.classList.remove('barcode-scanner-active');
  for (const h of handles) { try { await h.remove(); } catch (e) {} }
  handles = [];
  if (active) {
    active = false;
    try { await BarcodeScanner.stopScan(); } catch (e) {}
  }
}
