// خلفية الشاشة الرئيسية: شبكة نقاط وخطوط ثلاثية الأبعاد تدور ببطء وتميل مع حركة الإصبع أو الماوس.

// إسقاط نقطة ثلاثية الأبعاد على الشاشة بعد تدويرها حول المحورين Y ثم X
export function project([x, y, z], ry, rx, fov) {
  const x1 = x * Math.cos(ry) + z * Math.sin(ry);
  const z1 = -x * Math.sin(ry) + z * Math.cos(ry);
  const y1 = y * Math.cos(rx) - z1 * Math.sin(rx);
  const z2 = y * Math.sin(rx) + z1 * Math.cos(rx);
  const s = fov / (fov + z2); // الأبعد يصغر، والأقرب يكبر
  return { x: x1 * s, y: y1 * s, s, z: z2 };
}

export function startPlexus(canvas) {
  const ctx = canvas.getContext('2d');
  const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const N = 80, LINK = 0.85, FOV = 2.4;
  const pts = Array.from({ length: N }, (_, i) => ({
    p: [Math.random() * 2.6 - 1.3, Math.random() * 2.6 - 1.3, Math.random() * 2.6 - 1.3],
    red: i % 9 === 0, // نقاط حمراء قليلة مثل الصورة
    phase: Math.random() * 6.3,
  }));
  let w = 0, h = 0, tiltX = 0, tiltY = 0, aimX = 0, aimY = 0;
  const resize = () => {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    w = canvas.clientWidth; h = canvas.clientHeight;
    canvas.width = w * dpr; canvas.height = h * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  };
  const aim = (e) => { const t = e.touches ? e.touches[0] : e; aimY = (t.clientX / innerWidth - 0.5) * 0.9; aimX = (t.clientY / innerHeight - 0.5) * 0.6; };
  resize();
  if (!still) { addEventListener('resize', resize); addEventListener('pointermove', aim); addEventListener('touchmove', aim, { passive: true }); }

  const draw = (t) => {
    if (!canvas.isConnected) { // تركنا الرئيسية: نوقف كل شي
      removeEventListener('resize', resize); removeEventListener('pointermove', aim); removeEventListener('touchmove', aim);
      return;
    }
    tiltX += (aimX - tiltX) * 0.04; tiltY += (aimY - tiltY) * 0.04;
    const ry = t * 0.00006 + tiltY, rx = 0.35 + Math.sin(t * 0.00004) * 0.15 + tiltX;
    const scale = Math.max(w, h) * 0.5, cx = w / 2, cy = h / 2;
    const sp = pts.map((o) => { const q = project(o.p, ry, rx, FOV); return { ...q, x: cx + q.x * scale, y: cy + q.y * scale, red: o.red, phase: o.phase }; });
    ctx.clearRect(0, 0, w, h);
    ctx.lineWidth = 1;
    for (let i = 0; i < N; i++) {
      for (let j = i + 1; j < N; j++) {
        const a = pts[i].p, b = pts[j].p;
        const d = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
        if (d > LINK) continue;
        const depth = Math.min(sp[i].s, sp[j].s);
        const alpha = (1 - d / LINK) * 0.85 * Math.min(1, depth);
        ctx.strokeStyle = sp[i].red && sp[j].red ? `rgba(255,60,60,${alpha})` : `rgba(0,229,255,${alpha})`;
        ctx.beginPath(); ctx.moveTo(sp[i].x, sp[i].y); ctx.lineTo(sp[j].x, sp[j].y); ctx.stroke();
      }
    }
    for (const q of sp.sort((a, b) => b.z - a.z)) { // الأبعد يُرسم أول
      const r = 2.6 * Math.min(q.s, 1.4), glow = 0.55 + 0.45 * Math.sin(t * 0.002 + q.phase);
      const c = q.red ? '255,70,70' : '0,240,255';
      ctx.fillStyle = `rgba(${c},${0.12 * glow * q.s})`;
      ctx.beginPath(); ctx.arc(q.x, q.y, r * 3.2, 0, 7); ctx.fill();
      ctx.fillStyle = `rgba(${c},${Math.min(1, 0.45 + 0.5 * q.s) * (0.6 + 0.4 * glow)})`;
      ctx.beginPath(); ctx.arc(q.x, q.y, r, 0, 7); ctx.fill();
    }
    if (!still) requestAnimationFrame(draw);
  };
  requestAnimationFrame(draw);
}
