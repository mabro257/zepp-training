// Infekt-Frühwarnung, gleiche Regel wie in der App (public/js/health.js, healthAnalysis):
// mindestens zwei Körpersignale gleichzeitig (Ruhepuls, Hauttemperatur, HRV); "kurze Nacht" zählt nicht mit.
const addDays = (s, n) => { const d = new Date(s + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const median = (a) => { const s = a.filter((v) => v != null && isFinite(v)).sort((x, y) => x - y); if (!s.length) return null; const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const fmt = (v, d = 0) => (v > 0 ? "+" : v < 0 ? "−" : "±") + Math.abs(v).toLocaleString("de-DE", { minimumFractionDigits: d, maximumFractionDigits: d });

function base(src, date, key, minSpread, win = 30) {
  const vals = [];
  for (let i = 1; i <= win; i++) { const v = src[addDays(date, -i)]?.[key]; if (v != null) vals.push(v); }
  if (vals.length < 7) return null;
  const m = median(vals);
  return { m, spread: Math.max(minSpread, 1.4826 * median(vals.map((v) => Math.abs(v - m)))) };
}

// today = Datum in deutscher Zeit. Liefert { ref, signals } oder null.
export function infectionSignals(days, vitals, today) {
  const ref = [today, addDays(today, -1)].find((d) => days[d]?.rhr || vitals[d]) || today;
  const signals = [];
  const br = base(days, ref, "rhr", 1.5);
  if (days[ref]?.rhr && br && days[ref].rhr - br.m >= Math.max(3, 1.5 * br.spread)) signals.push(`Ruhepuls ${fmt(days[ref].rhr - br.m)} bpm`);
  const td = vitals[ref]?.tempDelta; if (td != null && td >= 0.3) signals.push(`Hauttemperatur ${fmt(td, 1)} °C`);
  const bh = base(vitals, ref, "hrv", 3);
  if (vitals[ref]?.hrv && bh && vitals[ref].hrv <= bh.m - 1.5 * bh.spread) signals.push(`HRV ${fmt(vitals[ref].hrv - bh.m)} ms`);
  return signals.length >= 2 ? { ref, signals } : null;
}
