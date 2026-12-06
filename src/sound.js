// أصوات التطبيق (مولّدة بالكود، بدون ملفات)
let ctx;
function ac() {
  if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)();
  if (ctx.state === 'suspended') ctx.resume();
  return ctx;
}
function tone(freq, start, dur, type = 'sine', vol = 0.4) {
  try {
    const c = ac();
    const o = c.createOscillator();
    const g = c.createGain();
    o.type = type;
    o.frequency.value = freq;
    const t = c.currentTime + start;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g);
    g.connect(c.destination);
    o.start(t);
    o.stop(t + dur + 0.05);
  } catch (e) {}
}
export function unlockAudio() { try { ac(); } catch (e) {} }
export function buzz(p) { try { navigator.vibrate && navigator.vibrate(p); } catch (e) {} }
export const sounds = {
  scan() { tone(1200, 0, 0.09); buzz(30); },                       // مسحة عادية
  itemDone() { tone(880, 0, 0.12); tone(1320, 0.13, 0.22); buzz([40, 40, 40]); }, // اكتمل عدد الصنف
  allDone() { [523, 659, 784, 1047].forEach((f, i) => tone(f, i * 0.15, 0.28)); buzz([80, 60, 80, 60, 160]); }, // انتهى الطلب/الفاتورة
  error() { tone(200, 0, 0.28, 'sawtooth', 0.5); tone(150, 0.3, 0.4, 'sawtooth', 0.5); buzz([200, 80, 200]); }, // غلط
  warn() { tone(440, 0, 0.18, 'square', 0.3); tone(440, 0.25, 0.18, 'square', 0.3); buzz([100, 60, 100]); },   // زيادة عن النظام
};
