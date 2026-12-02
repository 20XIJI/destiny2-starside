export const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
export const TAU = Math.PI * 2;

export const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
export const lerp = (a, b, t) => a + (b - a) * t;
export const mod = (a, n) => ((a % n) + n) % n;
export const ease = t => 1 - Math.pow(1 - t, 3);
export const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

export const rng = s => () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
export const fnv = s => { let h = 2166136261; for (const c of s) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; };

export function token(name) {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  const m = /^#([0-9a-f]{6})$/i.exec(v);
  if (!m) throw new Error(name + ' 不是 #rrggbb：' + v);
  return [1, 3, 5].map(i => parseInt(m[1].slice(i - 1, i + 1), 16)).join(',');
}

export function brush(canvas) {
  const g = canvas.getContext('2d');
  const BONE = token('--bone'), ACCENT = token('--accent');
  const FONT = '600 9px ' + getComputedStyle(document.documentElement).getPropertyValue('--font-disp');

  function diamond(x, y, r) {
    g.beginPath();
    g.moveTo(x, y - r); g.lineTo(x + r, y); g.lineTo(x, y + r); g.lineTo(x - r, y);
    g.closePath();
  }

  function stars(list, t, ox, yOf, H) {
    for (const s of list) {
      const x = s.x - ox * s.z * 34;
      const y = yOf(s);
      if (y < -20 || y > H + 20) continue;
      const a = s.a * (.72 + .28 * Math.sin(t * .001 * s.sp + s.ph));
      g.fillStyle = `rgba(${BONE},${a})`;
      g.beginPath(); g.arc(x, y, s.r, 0, TAU); g.fill();
      g.lineWidth = 1;
      if (s.glyph === 'spike') {
        const len = 4 + s.z * 9;
        g.strokeStyle = `rgba(${BONE},${a * .55})`;
        g.beginPath(); g.moveTo(x - len, y); g.lineTo(x + len, y); g.moveTo(x, y - len); g.lineTo(x, y + len); g.stroke();
      } else if (s.glyph === 'ring') {
        g.strokeStyle = `rgba(${BONE},${a * .6})`;
        g.beginPath(); g.arc(x, y, 3.6, 0, TAU); g.stroke();
      } else if (s.glyph === 'plus') {
        g.strokeStyle = `rgba(${BONE},${a * .7})`;
        g.beginPath(); g.moveTo(x - 2.5, y); g.lineTo(x + 2.5, y); g.moveTo(x, y - 2.5); g.lineTo(x, y + 2.5); g.stroke();
      }
    }
  }

  function haze(cx, cy, ang, half, alpha, W) {
    g.save();
    g.translate(cx, cy);
    g.rotate(ang);
    const gr = g.createLinearGradient(0, -half, 0, half);
    gr.addColorStop(0, `rgba(${BONE},0)`); gr.addColorStop(.5, `rgba(${BONE},${alpha})`); gr.addColorStop(1, `rgba(${BONE},0)`);
    g.fillStyle = gr; g.fillRect(-W, -half, W * 2, half * 2);
    g.restore();
  }

  function streak(A, B, e, f) {
    const hx = lerp(A[0], B[0], e), hy = lerp(A[1], B[1], e);
    const x1 = lerp(A[0], B[0], Math.max(0, e - .35)), y1 = lerp(A[1], B[1], Math.max(0, e - .35));
    const tail = g.createLinearGradient(x1, y1, hx, hy);
    tail.addColorStop(0, `rgba(${ACCENT},0)`); tail.addColorStop(1, `rgba(${ACCENT},.85)`);
    g.strokeStyle = tail; g.lineWidth = 1.4;
    g.beginPath(); g.moveTo(x1, y1); g.lineTo(hx, hy); g.stroke();
    g.fillStyle = `rgba(${BONE},${.9 * (1 - f * f)})`;
    g.beginPath(); g.arc(hx, hy, 1.7, 0, TAU); g.fill();
  }

  function con(k, pt, t) {
    if (t < k.born) return;
    const p = reduce ? 1 : clamp((t - k.born) / 2800, 0, 1), q = ease(p), n = k.e.length;

    g.lineWidth = 1;
    g.strokeStyle = `rgba(${BONE},.17)`;
    g.beginPath();
    k.e.forEach(([a, b], i) => {
      const f = clamp(q * n - i, 0, 1);
      if (f <= 0) return;
      const A = pt(a), B = pt(b);
      g.moveTo(A[0], A[1]); g.lineTo(lerp(A[0], B[0], f), lerp(A[1], B[1], f));
    });
    g.stroke();

    k.p.forEach((_, i) => {
      if (q * n < i - .15) return;
      const [x, y] = pt(i);
      g.fillStyle = `rgba(${BONE},${.8 * (.75 + .25 * Math.sin(t * .0014 + i * 1.7))})`;
      diamond(x, y, i === 0 ? 3.8 : 2.8); g.fill();
      if (i === 0) { g.strokeStyle = `rgba(${BONE},.32)`; diamond(x, y, 7.5); g.stroke(); }
    });

    if (p < 1) return;
    const [x0, y0] = pt(0);
    g.font = FONT;
    g.fillStyle = `rgba(${BONE},.3)`;
    g.fillText(k.lab, x0 - 4, y0 + 22 + Math.max(...k.p.map(v => v[1] - k.p[0][1])));

    if (reduce) return;
    const tt = t + (k.off || 0);
    const ei = Math.floor(tt / 3000) % n, f = (tt % 3000) / 1500;
    if (f >= 1) return;
    const [a, b] = k.e[ei];
    streak(pt(a), pt(b), ease(f), f);
  }

  function meteor(m, t, dy = 0) {
    const age = (t - m.t0) / 1000, f = age / m.life, sp = Math.hypot(m.vx, m.vy);
    const hx = m.x + m.vx * age, hy = m.y + m.vy * age - dy, len = m.len * (1 - f * .5), al = .85 * (1 - f * f);
    const x1 = hx - m.vx / sp * len, y1 = hy - m.vy / sp * len;
    const trail = g.createLinearGradient(x1, y1, hx, hy);
    trail.addColorStop(0, `rgba(${BONE},0)`); trail.addColorStop(1, `rgba(${BONE},${al})`);
    g.strokeStyle = trail; g.lineWidth = 1.3;
    g.beginPath(); g.moveTo(x1, y1); g.lineTo(hx, hy); g.stroke();
    g.fillStyle = `rgba(${BONE},${al})`;
    g.beginPath(); g.arc(hx, hy, 1.5, 0, TAU); g.fill();
  }

  return { g, BONE, diamond, stars, haze, con, meteor };
}
