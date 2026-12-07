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
// صوت المسح الأساسي: بيب قوي وحاد (موجة مربعة، أعلى مستوى)
function beep() { tone(2400, 0, 0.14, 'square', 1.0); }
export const sounds = {
  scan() { beep(); buzz(40); },                                                        // مسحة عادية
  itemDone() { beep(); tone(1760, 0.18, 0.12, 'square', 0.9); tone(2640, 0.32, 0.25, 'square', 0.9); buzz([40, 40, 40]); }, // اكتمل عدد الصنف
  allDone() { beep(); [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.18 + i * 0.15, 0.28, 'square', 0.8)); buzz([80, 60, 80, 60, 160]); }, // انتهى الطلب/الفاتورة
  error() { tone(200, 0, 0.28, 'sawtooth', 0.9); tone(150, 0.3, 0.4, 'sawtooth', 0.9); buzz([200, 80, 200]); }, // غلط
  warn() { beep(); tone(500, 0.18, 0.2, 'square', 0.9); tone(500, 0.44, 0.2, 'square', 0.9); buzz([100, 60, 100]); }, // زيادة عن النظام
};
