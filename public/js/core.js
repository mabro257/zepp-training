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
const fmtPace = (s) => { if (!s) return "–"; const r = Math.round(s); return `${Math.floor(r / 60)}:${String(r % 60).padStart(2, "0")}`; }; // erst runden, sonst entsteht 6:60
// Erst runden, dann Vorzeichen: keine "-0,0"; Minus als echtes Minuszeichen
const rnd = (v, d) => { const r = Math.round(v * 10 ** d) / 10 ** d; return r === 0 ? 0 : r; };
const nf = (v, d = 0) => v == null || !isFinite(v) ? "–" : rnd(v, d).toLocaleString("de-DE", { minimumFractionDigits: d, maximumFractionDigits: d }).replace(/^-/, "−");
const sg = (v, d = 0) => { if (v == null || !isFinite(v)) return "–"; const r = rnd(v, d); return (r > 0 ? "+" : r < 0 ? "−" : "±") + nf(Math.abs(r), d); };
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
const withUnit = (v, unit, d) => `${sg(v, d)} ${unit === "Punkte" && Math.abs(rnd(v, d)) === 1 ? "Punkt" : unit}`;
// Kurzfassung einer Erkenntnis für die Übersicht. diff = mit Einfluss minus ohne, better: +1 höher ist besser, −1 niedriger
const fxEffect = (cause, metric, w, diff, unit, d, better) => ({ kind: "effect", cause, metric, val: withUnit(diff, unit, d), good: diff * better > 0, solid: Math.abs(w.t) >= 2, size: Math.abs(w.t) * Math.sqrt(1 / w.na + 1 / w.nb) });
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
const workoutMaxHr = (w) => w.drv?.maxHr ?? (w.hrSeries?.length ? Math.max(...w.hrSeries.map((x) => x[1])) : w.maxHr);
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
// Krankheitstage (im Tagebuch als krank gemeldet) und die 3 Tage danach verfälschen Basiswerte und Vergleiche.
// Sie zählen deshalb nicht zum Basiswert und nicht zu den Zusammenhängen. Gesetzt in compute().
let SICK = new Set();
function sickSet(checkins) {
  const day = checkins?.day || {}, out = new Set();
  for (const [d, e] of Object.entries(day)) if (e?.value === 2) for (let i = 0; i <= 3; i++) out.add(addDays(d, i));
  return out;
}
function baseline(days, date, key, win = 30) {
  const vals = [];
  for (let i = 1; i <= win; i++) { const dt = addDays(date, -i); if (SICK.has(dt)) continue; const v = days[dt]?.[key]; if (v != null) vals.push(v); }
  if (vals.length < 7) return null;
  const m = median(vals);
  return { m, spread: Math.max(key === "rhr" ? 1.5 : 20, 1.4826 * median(vals.map((v) => Math.abs(v - m)))), n: vals.length };
}


// ================= Begriffe: Erklärung per Antippen =================
const GLOSS = {
  form: "Fitness minus Ermüdung. Positiv: frisch. Unter −10: produktive Belastung. Unter −30: Überlastung droht.",
  acwr: "Belastung der letzten 7 Tage geteilt durch den 4-Wochen-Schnitt. 0,8–1,3 ist ein sicherer Bereich, über 1,5 steigt das Verletzungsrisiko.",
  load: "Belastungspunkte (TRIMP): Dauer gewichtet nach Pulshöhe. 60 Minuten locker ergeben etwa 50–70 Punkte, eine harte Stunde deutlich mehr.",
  te: "Trainingseffekt der Uhr, Skala 1–5: unter 2 Erholung, 2–3 erhaltend, 3–4 verbessernd, ab 4 stark verbessernd.",
  decoupling: "Wie viel Tempo je Herzschlag in der zweiten Hälfte verloren geht. Unter 5 %: die Grundlage trägt über diese Dauer.",
  dprime: "Strecke, die du oberhalb deines Schwellentempos zusätzlich laufen kannst, bevor du stark nachlässt. Steht für Spritzigkeit.",
  cs: "Critical Speed: das Tempo, das du etwa 30–40 Minuten halten kannst. Grundlage für Pace-Zonen und Prognosen.",
  ef: "Laufökonomie: Meter pro Minute je Herzschlag, steigungsbereinigt. Höher heißt: bei gleichem Puls schneller.",
  hrv: "Herzfrequenzvariabilität im Schlaf. Höher bedeutet meist besser erholt. Entscheidend ist die Abweichung von deinem eigenen Normalbereich.",
  readiness: "Bereitschaftswert der Zepp-App (0–100). Die Tagesbewertung dieser App nutzt ihn nicht, sie rechnet mit Ruhepuls, HRV, Schlaf und Belastung.",
  fitness: "Fitness: 42-Tage-Schnitt der Belastung. Ermüdung: 7-Tage-Schnitt.",
};
const term = (key, label) => `${label}<button type="button" class="info" data-tip="${key}" aria-label="Erklärung zu ${label.replace(/<[^>]+>/g, "")}">?</button>`;
document.addEventListener("click", (e) => {
  const b = e.target.closest?.(".info"), tip = document.getElementById("tip");
  if (!tip) return;
  if (!b) { tip.hidden = true; return; }
  e.preventDefault(); e.stopPropagation();
  if (!tip.hidden && tip.dataset.for === b.dataset.tip) { tip.hidden = true; return; }
  tip.textContent = GLOSS[b.dataset.tip] || ""; tip.dataset.for = b.dataset.tip; tip.hidden = false;
  const r = b.getBoundingClientRect(), w = Math.min(300, innerWidth - 24);
  tip.style.width = w + "px";
  tip.style.left = Math.max(12, Math.min(innerWidth - w - 12, r.left + r.width / 2 - w / 2)) + "px";
  tip.style.top = (r.bottom + scrollY + 8) + "px";
});

// ================= Diagramme =================
const charts = {};
let P, R, I, REC, DATA, H, currentFilter = "all";
function destroyCharts() { Object.keys(charts).forEach((k) => { charts[k].destroy(); delete charts[k]; }); }
// mark = { dates, night }: Krankheit, Alkohol und gewählten Tag ins Diagramm zeichnen, Erklärung darunter
function mk(id, cfg, mark) {
  const el = document.getElementById(id); if (!el) return;
  if (mark) {
    const info = markInfo(mark.dates, mark.night);
    if (info.some((m) => m.sick || m.alc || m.sel)) {
      const pl = ((cfg.options ||= {}).plugins ||= {});
      pl.marks = { info, sickColor: css("--muted"), ink: css("--ink") }; // grau: eigene Farbe, kollidiert nicht mit Datenreihen
      if (info.some((m) => m.alc)) cfg.options.layout = { padding: { top: 10 } }; // Platz für die Alkohol-Dreiecke über der Fläche
      ((pl.tooltip ||= {}).callbacks ||= {}).footer = (items) => { const m = info[items[0]?.dataIndex]; return m ? markText(m, mark.night) : ""; };
      const has = (f) => info.some(f), it = (cls, txt) => `<span class="mki"><span class="mk ${cls}"></span>${txt}</span>`;
      el.parentElement.insertAdjacentHTML("afterend", `<p class="marknote">${[
        has((m) => m.sick === 2) ? it("mk-sick", "krank eingetragen") : "", has((m) => m.sick === 1) ? it("mk-rec", "3 Tage danach, zählen nicht zum Normalbereich") : "",
        has((m) => m.alc) ? it("mk-alc", mark.night ? "Alkohol am Vorabend" : "Alkohol an dem Tag") : "", has((m) => m.sel) ? it("mk-sel", "gewählter Tag") : ""].join("")}</p>`);
    }
  }
  charts[id] = new Chart(el, cfg);
}
// ---------- Markierungen: Krankheit, Alkohol, gewählter Tag ----------
let SEL_DAY = null; // in Schlaf oder Körper gewählter Tag (null = aktueller)
// night: Wert gehört zur Nacht vor dem Datum, Alkohol zählt dann vom Vortag
function markInfo(dates, night) {
  const alc = alcoholDays(), day = HEALTH.checkins?.day || {};
  return dates.map((d) => { const a = alc[night ? addDays(d, -1) : d];
    return { sick: day[d]?.value === 2 ? 2 : SICK.has(d) ? 1 : 0, alc: a?.a ? (a.lvl ? diaryLabel(a.lvl) : "ja") : null, sel: d === SEL_DAY }; });
}
const markText = (m, night) => [m.sick === 2 ? "Krank eingetragen" : m.sick ? "Kurz nach Krankheit" : "", m.alc ? `Alkohol ${night ? "am Vorabend" : "an dem Tag"}: ${m.alc}` : ""].filter(Boolean).join("\n");
// Hinweiszeile für einen einzelnen Tag
const dayFlags = (date, night) => { const t = markText(markInfo([date], night)[0], night); return t ? `<p class="dayflag">${t.replace("\n", " · ")}</p>` : ""; };
const marksPlugin = {
  id: "marks",
  beforeDatasetsDraw(c, _a, o) {
    if (!o?.info) return;
    const { ctx, chartArea: a, scales: { x } } = c, w = (a.right - a.left) / Math.max(1, o.info.length);
    ctx.save(); ctx.fillStyle = o.sickColor;
    o.info.forEach((m, i) => { if (!m.sick) return; const cx = x.getPixelForValue(i); ctx.globalAlpha = m.sick === 2 ? .28 : .13; ctx.fillRect(Math.max(a.left, cx - w / 2), a.top, Math.min(w, a.right - cx + w / 2), a.bottom - a.top); });
    ctx.restore();
  },
  afterDatasetsDraw(c, _a, o) {
    if (!o?.info) return;
    const { ctx, chartArea: a, scales: { x } } = c, hw = Math.max(2, Math.min(4, (a.right - a.left) / o.info.length / 2));
    ctx.save(); ctx.fillStyle = o.ink; ctx.strokeStyle = o.ink; ctx.lineWidth = 1;
    o.info.forEach((m, i) => {
      const cx = x.getPixelForValue(i);
      if (m.sel) { ctx.setLineDash([3, 3]); ctx.beginPath(); ctx.moveTo(cx, a.top); ctx.lineTo(cx, a.bottom); ctx.stroke(); ctx.setLineDash([]); }
      if (m.alc) { ctx.beginPath(); ctx.moveTo(cx - hw, a.top - 9); ctx.lineTo(cx + hw, a.top - 9); ctx.lineTo(cx, a.top - 2); ctx.closePath(); ctx.fill(); }
    });
    ctx.restore();
  },
};
// Kacheln und Sprunglinks: weich zum Abschnitt scrollen, Kopfzeile berücksichtigen
function bindJumps() {
  document.querySelectorAll("[data-jump]").forEach((a) => a.onclick = (e) => {
    e.preventDefault();
    const el = document.getElementById(a.dataset.jump); if (!el) return;
    const top = document.getElementById("appbar").getBoundingClientRect().bottom;
    window.scrollTo({ top: el.getBoundingClientRect().top + scrollY - top - 12, behavior: "smooth" });
  });
}
// Tagauswahl für Schlaf und Körper (Hash #schlaf/JJJJ-MM-TT); list = Tage mit Daten, aufsteigend
function dayNav(tab, cur, list, nowLabel, backLabel) {
  const latest = list.at(-1), i = list.indexOf(cur), href = (d) => `#${tab}${d === latest ? "" : "/" + d}`;
  const btn = (d, lab, sym) => d ? `<a class="iconbtn" href="${href(d)}" aria-label="${lab}">${sym}</a>` : `<span class="iconbtn off" aria-hidden="true">${sym}</span>`;
  const long = fmtDate(cur, { weekday: "long", day: "numeric", month: "long" });
  return `<div class="daynav">${btn(list[i - 1], "Tag davor", "‹")}
    <div class="daynav-t"><h2>${cur === latest ? nowLabel : long}</h2><span class="muted small">${cur === latest ? long : `<a href="#${tab}">${backLabel}</a>`}</span></div>
    ${btn(list[i + 1], "Tag danach", "›")}
    <label class="iconbtn cal" aria-label="Datum wählen"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/></svg>
      <input type="date" class="daypick" min="${list[0]}" max="${latest}" value="${cur}" tabindex="-1"></label></div>`;
}
function bindDayNav(tab, list) {
  const p = document.querySelector(".daypick"); if (!p) return;
  p.parentElement.onclick = (e) => { e.preventDefault(); try { p.showPicker(); } catch { p.focus(); } };
  p.onchange = () => { if (!p.value) return; const d = list.filter((x) => x <= p.value).at(-1) || list[0]; location.hash = `#${tab}${d === list.at(-1) ? "" : "/" + d}`; };
}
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

