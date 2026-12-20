// Gemeinsame Konfiguration, Helfer, Statistik und Diagramm-Grundlagen
// ================= Konfiguration =================
// Laufband (Typ 8/11) ist kein Trainingsfokus: zählt zur Belastung, wird aber unter „Sonstiges“ geführt.
const SPORTS = {
  run:    { label: "Laufen",         types: ["1"],  color: "--run",    fam: "run" },
  ride:   { label: "Rad draußen",    types: ["9"],  color: "--ride",   fam: "bike" },
  indoor: { label: "Indoor-Cycling", types: ["10"], color: "--indoor", fam: "bike" },
  other:  { label: "Sonstiges",      types: [],     color: "--other",  fam: "other" },
};
const FOCUS = ["run", "ride", "indoor"];
const ZONES = ["Z1 Regeneration", "Z2 Grundlage", "Z3 Tempo", "Z4 Schwelle", "Z5 Maximal"];
const ZPCT = [.5, .6, .7, .8, .9, 1];

// ================= Helfer =================
const css = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
const sportOf = (t) => Object.keys(SPORTS).find((k) => SPORTS[k].types.includes(String(t))) || "other";
const dayKey = (d) => d.toLocaleDateString("sv-SE");
const today = () => dayKey(new Date());
const addDays = (s, n) => { const d = new Date(s + "T12:00:00"); d.setDate(d.getDate() + n); return dayKey(d); };
const diffDays = (a, b) => Math.round((new Date(a + "T12:00:00") - new Date(b + "T12:00:00")) / 864e5);
const weekKey = (s) => { const d = new Date(s + "T12:00:00"); d.setDate(d.getDate() - (d.getDay() + 6) % 7); return dayKey(d); };
const fmtDate = (s, o = { day: "2-digit", month: "2-digit" }) => new Date(s + "T12:00:00").toLocaleDateString("de-DE", o);
const fmtDur = (sec) => { const m = Math.round(sec / 60); return m >= 60 ? `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")} h` : `${m} min`; };
const fmtH = (min) => { if (min == null || !isFinite(min)) return "–"; const m = Math.round(min); return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")} h`; };
const fmtPace = (s) => s ? `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}` : "–";
const nf = (v, d = 0) => v == null || !isFinite(v) ? "–" : v.toLocaleString("de-DE", { minimumFractionDigits: d, maximumFractionDigits: d });
const sg = (v, d = 0) => v == null || !isFinite(v) ? "–" : (v > 0 ? "+" : v < 0 ? "−" : "±") + nf(Math.abs(v), d);
const round5 = (v) => Math.round(v / 5) * 5;
const clean = (a) => a.filter((v) => v != null && isFinite(v));
const mean = (a) => { a = clean(a); return a.length ? a.reduce((s, x) => s + x, 0) / a.length : null; };
const median = (a) => { const s = clean(a).sort((x, y) => x - y); if (!s.length) return null; const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const sd = (a) => { a = clean(a); if (a.length < 2) return null; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
const quantile = (a, q) => { const s = clean(a).sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.floor(q * s.length))] : null; };
function welch(a, b, min = 5) {
  a = clean(a); b = clean(b);
  if (a.length < min || b.length < min) return null;
  const se = Math.sqrt(sd(a) ** 2 / a.length + sd(b) ** 2 / b.length), diff = mean(a) - mean(b);
  return { diff, t: se > 0 ? diff / se : 0, na: a.length, nb: b.length, ma: mean(a), mb: mean(b) };
}
const strength = (r) => r && Math.abs(r.t) >= 2 ? "belastbar" : "Tendenz";
const speedOf = (w) => w.distanceM && w.durationSec ? w.distanceM / w.durationSec : null; // m/s
const paceOf = (w) => w.paceSecKm || (w.distanceM ? w.durationSec / (w.distanceM / 1000) : null);
const tempoTxt = (w) => !w.distanceM ? "–" : SPORTS[w.sport].fam === "run" ? `${fmtPace(paceOf(w))} /km` : `${nf(speedOf(w) * 3.6, 1)} km/h`;

// ================= Pulsparameter aus Messwerten =================
// Max. Puls: je Einheit der höchste 15-s-Mittelwert der Pulskurve (glättet Sensor-Spitzen), sonst der Maximalpuls der Uhr.
// Gezählt wird der höchste Wert, den mindestens eine zweite Einheit bis auf 8 bpm bestätigt.
function robustMax(values) {
  const s = clean(values).filter((v) => v >= 120 && v <= 230).sort((a, b) => b - a);
  if (!s.length) return null;
  for (let i = 0; i < s.length - 1; i++) if (s[i] - s[i + 1] <= 8) return { value: Math.round(s[i]), n: s.length };
  return { value: Math.round(s[s.length - 1]), n: s.length };
}
const workoutMaxHr = (w) => w.hrSeries?.length ? Math.max(...w.hrSeries.map((x) => x[1])) : w.maxHr;
function deriveHr(ws, days) {
  const recent = ws.filter((w) => w.date >= addDays(today(), -730));
  const global = robustMax(recent.map(workoutMaxHr)) || { value: 190, n: 0, fallback: true };
  const byFam = { other: { ...global, own: false } };
  for (const f of ["run", "bike"]) {
    const vals = recent.filter((w) => SPORTS[w.sport].fam === f).map(workoutMaxHr);
    const r = clean(vals).length >= 8 ? robustMax(vals) : null;
    byFam[f] = r ? { ...r, own: true } : { ...global, own: false };
  }
  const rhrDates = Object.keys(days).filter((d) => days[d].rhr).sort();
  const globalRest = median(rhrDates.map((d) => days[d].rhr));
  const cache = {};
  const restAt = (date) => {
    if (cache[date] !== undefined) return cache[date];
    const from = addDays(date, -30);
    const vals = rhrDates.filter((d) => d > from && d <= date).map((d) => days[d].rhr);
    return (cache[date] = vals.length >= 5 ? median(vals) : globalRest);
  };
  const zoneBpm = (fam) => ZPCT.map((p) => Math.round(p * byFam[fam].value));
  return { global, byFam, restAt, globalRest, zoneBpm };
}
function baseline(days, date, key, win = 30) {
  const vals = [];
  for (let i = 1; i <= win; i++) { const v = days[addDays(date, -i)]?.[key]; if (v != null) vals.push(v); }
  if (vals.length < 7) return null;
  const m = median(vals);
  return { m, spread: Math.max(key === "rhr" ? 1.5 : 20, 1.4826 * median(vals.map((v) => Math.abs(v - m)))), n: vals.length };
}


// ================= Diagramme =================
const charts = {};
let P, R, I, REC, DATA, H, currentFilter = "all";
function destroyCharts() { Object.keys(charts).forEach((k) => { charts[k].destroy(); delete charts[k]; }); }
function mk(id, cfg) { const el = document.getElementById(id); if (el) charts[id] = new Chart(el, cfg); }
const ax = (text) => ({ display: true, text, font: { size: 11, weight: "500" } });
const legendBottom = { position: "bottom", labels: { boxWidth: 10, boxHeight: 10, font: { size: 11 } } };
const baseOpts = (extra = {}) => ({ responsive: true, maintainAspectRatio: false, animation: false, interaction: { mode: "index", intersect: false }, plugins: { legend: legendBottom }, ...extra });
const zoneBandsPlugin = {
  id: "zoneBands",
  beforeDatasetsDraw(c, _a, o) {
    if (!o?.bands) return;
    const { ctx, chartArea: a, scales: { y } } = c;
    o.bands.forEach(([lo, hi, col]) => {
      const top = Math.max(a.top, y.getPixelForValue(hi)), bot = Math.min(a.bottom, y.getPixelForValue(lo));
      if (bot <= top) return;
      ctx.save(); ctx.globalAlpha = .16; ctx.fillStyle = col; ctx.fillRect(a.left, top, a.right - a.left, bot - top); ctx.restore();
    });
  },
};

