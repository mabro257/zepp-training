// Kennzahlen aus den Verläufen einer Einheit, auf dem Server vorgerechnet.
// So braucht die Einheiten-Liste die Verläufe selbst nicht; die lädt die App erst in der Detailansicht.
// Gleiche Logik wie in public/js/training.js (decoupling, bestEfforts, paceAtHr) und core.js (workoutMaxHr).
// Wer dort etwas ändert, muss es hier auch ändern.
const mean = (a) => { a = a.filter((v) => v != null && isFinite(v)); return a.length ? a.reduce((s, x) => s + x, 0) / a.length : null; };
const median = (a) => { const s = a.filter((v) => v != null && isFinite(v)).sort((x, y) => x - y); if (!s.length) return null; const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const sd = (a) => { const m = mean(a); return a.length > 1 ? Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)) : 0; };

export const PERF_D = [60, 180, 300, 600, 720, 1200, 1800, 3600];
export const PAH_REFS = Array.from({ length: 21 }, (_, i) => 90 + i * 5); // 90 bis 190 bpm, die App nutzt Vielfache von 5

// Aerobe Entkopplung; die Einschränkung auf Sportarten (nicht Indoor) macht die App
function decoupling(w) {
  if (!w.hrSeries || !w.speedSeries || !(w.durationSec >= 40 * 60)) return null;
  const sp = Object.fromEntries(w.gapSeries || w.speedSeries);
  const pts = w.hrSeries.filter(([t]) => t >= 600 && sp[t] > .5).map(([t, h]) => [t, h, sp[t]]);
  if (pts.length < 40) return null;
  const mid = pts[Math.floor(pts.length / 2)][0];
  const ef = (a) => mean(a.map((p) => p[2])) / mean(a.map((p) => p[1]));
  const e1 = ef(pts.filter((p) => p[0] < mid)), e2 = ef(pts.filter((p) => p[0] >= mid));
  return e1 > 0 ? (e1 - e2) / e1 * 100 : null;
}

function bestEfforts(w) {
  const ser = w.speedSeries; if (!ser || ser.length < 5) return null;
  const step = 15, t0 = ser[0][0], n = Math.round((ser[ser.length - 1][0] - t0) / step) + 1;
  const v = new Array(n).fill(null), h = new Array(n).fill(null);
  for (const [t, x] of ser) if (x > 0.8 && x < 7) v[Math.round((t - t0) / step)] = x;
  if (w.hrSeries) for (const [t, x] of w.hrSeries) { const i = Math.round((t - t0) / step); if (i >= 0 && i < n) h[i] = x; }
  const out = {};
  for (const D of PERF_D) {
    const k = D / step; if (k > n) continue;
    let sum = 0, nulls = 0, best = null;
    for (let i = 0; i < n; i++) {
      if (v[i] == null) nulls++; else sum += v[i];
      if (i >= k) { if (v[i - k] == null) nulls--; else sum -= v[i - k]; }
      if (i >= k - 1 && nulls <= Math.floor(k * .1)) { const avg = sum / (k - nulls); if (!best || avg > best.v) best = { v: avg, end: i }; }
    }
    if (best) out[D] = { v: best.v, hr: mean(h.slice(best.end - k + 1, best.end + 1)) };
  }
  return out;
}

function paceAtHr(w, ref) {
  if (!w.hrSeries) return null;
  const src = w.gapSeries || w.speedSeries; if (!src) return null;
  const sp = Object.fromEntries(src);
  const pts = w.hrSeries.filter(([t, h]) => t >= 600 && sp[t] > 1.5 && sp[t] < 7 && Math.abs(h - ref) <= 15).map(([t, h]) => [h, sp[t]]);
  if (pts.length < 20) return null;
  const hs = pts.map((p) => p[0]), vs = pts.map((p) => p[1]);
  let v = null;
  if (sd(hs) >= 3 && Math.min(...hs) <= ref + 2 && Math.max(...hs) >= ref - 2) {
    const mh = mean(hs), mv = mean(vs); let num = 0, den = 0;
    for (const [h, x] of pts) { num += (h - mh) * (x - mv); den += (h - mh) ** 2; }
    const b = den > 0 ? num / den : 0;
    if (b > 0) v = mv + b * (ref - mh);
  }
  if (v == null) { const near = pts.filter((p) => Math.abs(p[0] - ref) <= 3); if (near.length >= 12) v = median(near.map((p) => p[1])); }
  return v > 1.5 && v < 7 ? 1000 / v : null;
}

const r = (x, d) => x == null ? null : Math.round(x * 10 ** d) / 10 ** d;

// Liefert die vorgerechneten Felder oder null, wenn die Einheit keine Verläufe hat
export function derive(w) {
  if (!w.hrSeries && !w.speedSeries && !w.gapSeries) return null;
  const pah = {};
  for (const ref of PAH_REFS) { const p = paceAtHr(w, ref); if (p != null) pah[ref] = r(p, 2); }
  const best = bestEfforts(w);
  if (best) for (const b of Object.values(best)) { b.v = r(b.v, 4); b.hr = r(b.hr, 1); }
  return {
    gapSpeed: w.gapSeries ? r(mean(w.gapSeries.map(([, v]) => v)), 4) : null,
    maxHr: w.hrSeries?.length ? Math.max(...w.hrSeries.map((x) => x[1])) : null,
    dec: r(decoupling(w), 2),
    best, pah,
  };
}

// Einheit für die Liste: ohne Verläufe, mit vorgerechneten Feldern
export function liteWorkout({ raw, source, detailTries, detailVersion, tries2, tries3, tries4, hrSeries, speedSeries, gapSeries, ...w }) {
  const full = { ...w, hrSeries, speedSeries, gapSeries };
  const drv = derive(full);
  return drv ? { ...w, hasSeries: true, drv } : w;
}
