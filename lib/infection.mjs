// Infekt-Frühwarnung, gleiche Regel wie in der App (public/js/health.js healthAnalysis, public/js/diary.js infectionCheck):
// mindestens zwei Körpersignale gleichzeitig (Ruhepuls, Hauttemperatur, HRV); "kurze Nacht" zählt nicht mit.
// Krankheitstage (+3 Tage danach) zählen nicht zum Basiswert. Schwellen passen sich ab 5 beantworteten Signalen an.
export const addDays = (s, n) => { const d = new Date(s + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const median = (a) => { const s = a.filter((v) => v != null && isFinite(v)).sort((x, y) => x - y); if (!s.length) return null; const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const fmt = (v, d = 0) => { const r = Math.round(v * 10 ** d) / 10 ** d; return (r > 0 ? "+" : r < 0 ? "−" : "±") + Math.abs(r).toLocaleString("de-DE", { minimumFractionDigits: d, maximumFractionDigits: d }); };

export const INF_LEVELS = {
  "-1": { rhrMin: 2.5, rhrK: 1.25, temp: 0.25, hrvK: 1.25 },
  "0": { rhrMin: 3, rhrK: 1.5, temp: 0.3, hrvK: 1.5 },
  "1": { rhrMin: 4, rhrK: 2, temp: 0.4, hrvK: 2 },
};

export function sickSet(checkins) {
  const out = new Set();
  for (const [d, e] of Object.entries(checkins?.day || {})) if (e?.value === 2) for (let i = 0; i <= 3; i++) out.add(addDays(d, i));
  return out;
}

// Trefferquote wie in der App; today = Datum in deutscher Zeit
export function infectionCheck(signals, checkins, today) {
  const sig = Object.keys(signals || {}).sort(), fu = checkins?.followup || {}, day = checkins?.day || {};
  const sickNear = (s) => Object.keys(day).some((d) => day[d].value === 2 && d >= s && d <= addDays(s, 3));
  const hit = (s) => fu[s] ? fu[s].value === 1 : sickNear(s) ? true : day[s] && today > addDays(s, 5) ? false : null;
  const answered = sig.filter((s) => hit(s) != null), hits = answered.filter(hit).length;
  const sickDays = Object.keys(day).filter((d) => day[d].value === 2).sort();
  const episodes = sickDays.filter((d, i) => i === 0 || sickDays[i - 1] !== addDays(d, -1));
  const missed = episodes.filter((d) => !sig.some((s) => s >= addDays(d, -3) && s <= d)).length;
  return { answered: answered.length, hits, missed };
}
export function infectionLevel(c) {
  if (c.answered < 5) return 0;
  if ((c.answered - c.hits) / c.answered >= 0.5) return 1;
  if (c.missed >= 2 && c.missed >= c.hits) return -1;
  return 0;
}

function base(src, date, key, minSpread, sick, win = 30) {
  const vals = [];
  for (let i = 1; i <= win; i++) { const dt = addDays(date, -i); if (sick.has(dt)) continue; const v = src[dt]?.[key]; if (v != null) vals.push(v); }
  if (vals.length < 7) return null;
  const m = median(vals);
  return { m, spread: Math.max(minSpread, 1.4826 * median(vals.map((v) => Math.abs(v - m)))) };
}

// Liefert { ref, signals, level } oder null.
export function infectionSignals(days, vitals, today, extra = {}) {
  const sick = sickSet(extra.checkins);
  const level = infectionLevel(infectionCheck(extra.signals, extra.checkins, today)), th = INF_LEVELS[level];
  const ref = [today, addDays(today, -1)].find((d) => days[d]?.rhr || vitals[d]) || today;
  const signals = [];
  const br = base(days, ref, "rhr", 1.5, sick);
  if (days[ref]?.rhr && br && days[ref].rhr - br.m >= Math.max(th.rhrMin, th.rhrK * br.spread)) signals.push(`Ruhepuls ${fmt(days[ref].rhr - br.m)} bpm`);
  const td = vitals[ref]?.tempDelta; if (td != null && td >= th.temp) signals.push(`Hauttemperatur ${fmt(td, 1)} °C`);
  const bh = base(vitals, ref, "hrv", 3, sick);
  if (vitals[ref]?.hrv && bh && vitals[ref].hrv <= bh.m - th.hrvK * bh.spread) signals.push(`HRV ${fmt(vitals[ref].hrv - bh.m)} ms`);
  return signals.length >= 2 ? { ref, signals, level } : null;
}
