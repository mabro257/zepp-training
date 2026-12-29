// Training: Analytik, Leistung, Empfehlung, Ansichten
// ================= Analytik =================
function prepare(data) {
  const days = data.days || {};
  const ws = data.workouts.filter((w) => w.start && w.durationSec);
  for (const w of ws) { w.sport = sportOf(w.type); w.date = dayKey(new Date(w.start * 1000)); if (w.te > 5) w.te /= 10; if (w.anaerobicTe > 5) w.anaerobicTe /= 10; }
  const hr = deriveHr(ws, days);
  const trimpF = (x) => x * 0.64 * Math.exp(1.92 * x);
  for (const w of ws) {
    const fam = SPORTS[w.sport].fam, max = hr.byFam[fam].value, rest = hr.restAt(w.date) ?? 60;
    w.hrMaxUsed = max; w.hrRestUsed = rest;
    const hrr = (h) => Math.min(1, Math.max(0, (h - rest) / (max - rest)));
    if (w.hrBins) {
      w.zones = [0, 0, 0, 0, 0]; w.load = 0;
      for (const [bin, sec] of Object.entries(w.hrBins)) {
        const h = Number(bin) + 2.5, p = h / max;
        w.zones[p < .6 ? 0 : p < .7 ? 1 : p < .8 ? 2 : p < .9 ? 3 : 4] += sec;
        w.load += (sec / 60) * trimpF(hrr(h));
      }
    } else {
      w.zones = null;
      w.load = w.avgHr ? (w.durationSec / 60) * trimpF(hrr(w.avgHr)) : 0;
    }
    const zt = w.zones ? w.zones.reduce((a, b) => a + b, 0) : 0;
    w.hardShare = zt ? (w.zones[3] + w.zones[4]) / zt : w.avgHr ? (w.avgHr / max >= .82 ? .5 : 0) : 0;
    w.easyShare = zt ? (w.zones[0] + w.zones[1]) / zt : w.avgHr ? (w.avgHr / max < .72 ? 1 : 0) : null;
    // Vom Server vorgerechnet (w.drv, lib/derive.mjs), sonst hier aus den Verläufen (Beispieldaten)
    if (w.drv) w.gapSpeed = w.drv.gapSpeed; else if (w.gapSeries) w.gapSpeed = mean(w.gapSeries.map(([, v]) => v));
    if (w.sport === "run" && w.avgHr && w.distanceM > 1000) w.ef = ((w.gapSpeed ? w.gapSpeed * 60 : w.distanceM / (w.durationSec / 60))) / w.avgHr;
    w.decoupling = w.drv ? (w.sport === "indoor" ? null : w.drv.dec) : decoupling(w);
  }
  const runs = ws.filter((w) => w.ef);
  runs.forEach((w, i) => {
    const prev = runs.slice(Math.max(0, i - 10), i).filter((p) => p.date >= addDays(w.date, -90)).map((p) => p.ef);
    w.efRes = prev.length >= 5 ? (w.ef / median(prev) - 1) * 100 : null;
  });
  const series = loadSeries(ws);
  const byDate = Object.fromEntries(series.map((d) => [d.date, d]));
  const hardThr = quantile(series.filter((d) => d.load > 0).map((d) => d.load), .8);
  for (const w of ws) {
    const d = byDate[addDays(w.date, -1)];
    w.tsbBefore = d ? d.ctl - d.atl : null;
    w.isHard = w.hardShare >= .15 || (hardThr && w.load >= hardThr);
  }
  for (const w of runs) w.tsb = byDate[w.date]?.tsb ?? null;
  const byId = Object.fromEntries(ws.map((w) => [w.id, w]));
  return { ws, days, hr, series, byDate, hardThr, byId };
}
// Aerobe Entkopplung (Pa:HR): Tempo je Herzschlag in der ersten gegen die zweite Hälfte,
// ohne die ersten 10 Minuten. Unter 5 % gilt die aerobe Ausdauer für diese Dauer als gut.
function decoupling(w) {
  if (!w.hrSeries || !w.speedSeries || w.sport === "indoor" || w.durationSec < 40 * 60) return null;
  const sp = Object.fromEntries(w.gapSeries || w.speedSeries);
  const pts = w.hrSeries.filter(([t]) => t >= 600 && sp[t] > .5).map(([t, h]) => [t, h, sp[t]]);
  if (pts.length < 40) return null;
  const mid = pts[Math.floor(pts.length / 2)][0];
  const ef = (a) => mean(a.map((p) => p[2])) / mean(a.map((p) => p[1]));
  const e1 = ef(pts.filter((p) => p[0] < mid)), e2 = ef(pts.filter((p) => p[0] >= mid));
  return e1 > 0 ? (e1 - e2) / e1 * 100 : null;
}

function loadSeries(ws) {
  if (!ws.length) return [];
  const perDay = {};
  for (const w of ws) perDay[w.date] = (perDay[w.date] || 0) + w.load;
  const out = []; let ctl = 0, atl = 0;
  for (let d = ws[0].date; d <= today(); d = addDays(d, 1)) {
    const load = perDay[d] || 0, tsb = ctl - atl;
    ctl += (load - ctl) / 42; atl += (load - atl) / 7;
    out.push({ date: d, load, ctl, atl, tsb });
  }
  return out;
}

function readiness(P) {
  const { days, series } = P;
  const last = series[series.length - 1];
  const l7 = mean(series.slice(-7).map((d) => d.load)), l28 = mean(series.slice(-28).map((d) => d.load));
  const acwr = l28 > 0 ? l7 / l28 : null;
  const t = today();
  const dRef = [t, addDays(t, -1)].find((d) => days[d]?.rhr || days[d]?.sleepMin) || null;
  const day = dRef ? days[dRef] : {};
  const bR = dRef ? baseline(days, dRef, "rhr") : null, bS = dRef ? baseline(days, dRef, "sleepMin") : null;
  const reasons = []; let score = 0, rhrDelta = null, sleepDelta = null, rhrZ = 0;
  if (day.rhr && bR) {
    rhrDelta = day.rhr - bR.m; rhrZ = rhrDelta / bR.spread;
    if (rhrZ >= 1.5) { score -= 2; reasons.push(["neg", `Ruhepuls ${nf(rhrDelta)} bpm über deinem Basiswert`]); }
    else if (rhrZ >= .75) { score -= 1; reasons.push(["neg", `Ruhepuls leicht erhöht (${sg(rhrDelta)} bpm)`]); }
    else if (rhrZ <= -.5) { score += .5; reasons.push(["pos", `Ruhepuls unter Basiswert (${sg(rhrDelta)} bpm)`]); }
    else reasons.push(["", "Ruhepuls im normalen Bereich"]);
  }
  if (day.sleepMin && bS) {
    sleepDelta = day.sleepMin - bS.m;
    if (sleepDelta <= -60) { score -= 1; reasons.push(["neg", `Schlaf ${fmtH(day.sleepMin)}, ${nf(-sleepDelta)} min unter deinem Schnitt`]); }
    else if (sleepDelta <= -30) { score -= .5; reasons.push(["neg", `Etwas kürzer geschlafen (${fmtH(day.sleepMin)})`]); }
    else if (sleepDelta >= 30) { score += .5; reasons.push(["pos", `Viel Schlaf (${fmtH(day.sleepMin)})`]); }
    else reasons.push(["", `Schlaf normal (${fmtH(day.sleepMin)})`]);
  }
  if (last.tsb < -30) { score -= 2; reasons.push(["neg", "Ermüdung liegt weit über der Fitness"]); }
  else if (last.tsb < -10) { score -= .5; reasons.push(["", "Produktive Belastungsphase"]); }
  else if (last.tsb > 5) { score += 1; reasons.push(["pos", "Frisch: Ermüdung unter Fitness"]); }
  if (acwr > 1.5) { score -= 1.5; reasons.push(["neg", `Belastungssprung: letzte 7 Tage ${nf(acwr, 1)}× so hoch wie der 4-Wochen-Schnitt`]); }
  const level = score >= 1 ? 3 : score > -1 ? 2 : score > -3 ? 1 : 0;
  const state = [["Ruhetag", "Mehrere Erholungssignale sind negativ."], ["Locker bleiben", "Heute nur Z1–Z2 oder kurz."],
    ["Normal trainieren", "Geplantes Training ist okay."], ["Bereit für hart", "Gute Voraussetzungen für eine Qualitätseinheit."]][level];
  return { level, state, reasons, rhr: day.rhr, rhrDelta, rhrZ, sleep: day.sleepMin, sleepDelta, last, acwr, dRef, hasDayData: !!(bR || bS) };
}

function buildInsights(P) {
  const { ws, days, series, hardThr } = P;
  const out = [];
  const hasDays = Object.values(days).some((d) => d.rhr);
  const rec = { hard: [[], [], []], ctrl: [], sleepHard: [], sleepCtrl: [], recoveryDays: null, shortSleepPenalty: null, rhrPenalty: null };
  if (hasDays && hardThr) {
    for (const d of series) {
      const b = baseline(days, d.date, "rhr"), bs = baseline(days, d.date, "sleepMin"), prev = P.byDate[addDays(d.date, -1)];
      if (d.load >= hardThr) {
        for (let k = 1; k <= 3; k++) { const r = days[addDays(d.date, k)]?.rhr; if (r && b) rec.hard[k - 1].push(r - b.m); }
        const s = days[addDays(d.date, 1)]?.sleepMin; if (s && bs) rec.sleepHard.push(s - bs.m);
      } else if (d.load === 0 && prev && prev.load === 0) {
        const r = days[addDays(d.date, 1)]?.rhr; if (r && b) rec.ctrl.push(r - b.m);
        const s = days[addDays(d.date, 1)]?.sleepMin; if (s && bs) rec.sleepCtrl.push(s - bs.m);
      }
    }
    const w1 = welch(rec.hard[0], rec.ctrl);
    if (w1) {
      const ctrlM = mean(rec.ctrl);
      const back = [0, 1, 2].find((i) => (mean(rec.hard[i]) ?? 99) - ctrlM <= .5);
      rec.recoveryDays = back === undefined ? 3 : back + 1;
      out.push({ cls: w1.t >= 2 ? "solid" : "", title: "Erholung nach harten Tagen", fx: fxEffect("Harter Trainingstag", "Ruhepuls", w1, w1.diff, "bpm", 1, -1),
        text: `Nach deinen härtesten 20 % der Trainingstage liegt der Ruhepuls in der Folgenacht ${nf(Math.abs(w1.diff), 1)} bpm ${w1.diff >= 0 ? "höher" : "niedriger"} als nach Ruhetagen. `
          + (back === undefined ? "Auch drei Tage später ist er noch erhöht." : back === 0 ? "Schon am nächsten Tag ist er wieder normal." : `Nach ${back + 1} Tagen ist er wieder auf Normalniveau.`),
        meta: `${strength(w1)}, ${w1.na} harte Tage gegen ${w1.nb} Ruhetage` });
    }
    const ws1 = welch(rec.sleepHard, rec.sleepCtrl);
    if (ws1 && Math.abs(ws1.diff) >= 10) out.push({ cls: Math.abs(ws1.t) >= 2 ? "solid" : "", title: "Schlaf nach harten Tagen", fx: fxEffect("Harter Trainingstag", "Schlafdauer", ws1, ws1.diff, "min", 0, 1),
      text: ws1.diff < 0 ? `Nach harten Tagen schläfst du im Schnitt ${nf(-ws1.diff)} min kürzer als nach Ruhetagen.` : `Nach harten Tagen schläfst du im Schnitt ${nf(ws1.diff)} min länger.`,
      meta: `${strength(ws1)}, ${ws1.na} gegen ${ws1.nb} Nächte` });
  }
  const runs = ws.filter((w) => w.efRes != null);
  const cond = [];
  if (hasDays) {
    const short = [], normal = [], high = [], low = [];
    for (const w of runs) {
      const bs = baseline(days, w.date, "sleepMin"), br = baseline(days, w.date, "rhr"), s = days[w.date]?.sleepMin, r = days[w.date]?.rhr;
      if (s && bs) (s - bs.m <= -45 ? short : normal).push(w.efRes);
      if (r && br) (r - br.m >= Math.max(3, br.spread) ? high : low).push(w.efRes);
    }
    const a = welch(normal, short, 4), b = welch(low, high, 4);
    if (a) { cond.push(["Schlaf normal", a.ma, a.na], ["Schlaf kurz", a.mb, a.nb]); if (a.t >= 2) rec.shortSleepPenalty = a.diff;
      if (Math.abs(a.diff) >= .5) out.push({ cls: Math.abs(a.t) >= 2 ? "solid" : "", title: "Schlaf und Laufökonomie", fx: fxEffect("Kurze Nacht", "Laufökonomie", a, -a.diff, "%", 1, 1),
        text: `Nach einer kurzen Nacht (mindestens 45 min unter deinem Schnitt) ist deine Laufökonomie ${nf(Math.abs(a.diff), 1)} % ${a.diff > 0 ? "schlechter" : "besser"} als nach normalem Schlaf.`,
        meta: `${strength(a)}, ${a.nb} Läufe nach kurzer gegen ${a.na} nach normaler Nacht` }); }
    if (b) { cond.push(["Ruhepuls normal", b.ma, b.na], ["Ruhepuls erhöht", b.mb, b.nb]); if (b.t >= 2) rec.rhrPenalty = b.diff;
      if (Math.abs(b.diff) >= .5) out.push({ cls: Math.abs(b.t) >= 2 ? "solid" : "", title: "Ruhepuls als Frühwarnsignal", fx: fxEffect("Erhöhter Ruhepuls", "Laufökonomie", b, -b.diff, "%", 1, 1),
        text: `Ist dein Ruhepuls morgens erhöht, läufst du ${nf(Math.abs(b.diff), 1)} % ${b.diff > 0 ? "unökonomischer" : "ökonomischer"}.`,
        meta: `${strength(b)}, ${b.nb} gegen ${b.na} Läufe` }); }
  }
  const c = welch(runs.filter((w) => w.tsb != null && w.tsb >= 0).map((w) => w.efRes), runs.filter((w) => w.tsb != null && w.tsb < -15).map((w) => w.efRes), 4);
  if (c) { cond.push(["Form positiv", c.ma, c.na], ["Form unter −15", c.mb, c.nb]);
    if (Math.abs(c.diff) >= .5) out.push({ cls: Math.abs(c.t) >= 2 ? "solid" : "", title: "Form und Laufökonomie", fx: fxEffect("Ausgeruht laufen", "Laufökonomie", c, c.diff, "%", 1, 1),
      text: `Mit positiver Form bist du ${nf(Math.abs(c.diff), 1)} % ${c.diff > 0 ? "ökonomischer" : "unökonomischer"} unterwegs als in stark ermüdeten Phasen.`,
      meta: `${strength(c)}, ${c.na} gegen ${c.nb} Läufe` }); }
  if (hasDays && series.length > 50) {
    const t = today(), s = series, ctlNow = s[s.length - 1].ctl, ctlThen = s[Math.max(0, s.length - 43)].ctl;
    const rNow = median([...Array(14)].map((_, i) => days[addDays(t, -i)]?.rhr)), rThen = median([...Array(14)].map((_, i) => days[addDays(t, -42 - i)]?.rhr));
    if (rNow && rThen && ctlThen > 0) {
      const dc = (ctlNow / ctlThen - 1) * 100, dr = rNow - rThen, up = dc > 5, down = dc < -5, rUp = dr >= 2, rDown = dr <= -1.5;
      const [cls, text] = up && rDown ? ["solid", "Fitness steigt, Ruhepuls sinkt: Das Training schlägt an."]
        : up && rUp ? ["warn", "Fitness und Ruhepuls steigen: Die Belastung wächst schneller als die Erholung."]
        : down && rUp ? ["warn", "Weniger Training, trotzdem höherer Ruhepuls: eher Stress, Schlaf oder Infekt."]
        : down && rDown ? ["", "Weniger Training, niedrigerer Ruhepuls: Erholungsphase."] : ["", `${up ? "Die Fitness steigt" : down ? "Die Fitness sinkt" : "Die Fitness ist stabil"}, der Ruhepuls ${rUp ? "ist höher" : rDown ? "ist niedriger" : "bleibt stabil"}.`];
      rec.adaptation = cls;
      out.push({ cls, title: "Anpassung über 6 Wochen", fx: { kind: "trend", name: "Fitness", since: "gegen vor 6 Wochen", from: nf(ctlThen), to: nf(ctlNow), word: up ? "steigt" : down ? "sinkt" : "stabil", good: cls === "solid" ? 1 : 0, head: up ? "Belastung wächst schneller als die Erholung" : "Ruhepuls höher trotz weniger Training", act: up ? "Diese Woche 1 bis 2 ruhige Tage einplanen." : "Auf Schlaf, Stress und Infektzeichen achten.", big: `${sg(dr, 1)} bpm` }, text: `Fitness ${sg(dc)} %, Ruhepuls ${sg(dr, 1)} bpm. ${text}`, meta: "Letzte 14 Tage gegen dieselben 14 Tage vor 6 Wochen" });
    }
  }
  const w7 = series.slice(-7).map((d) => d.load), mono = sd(w7) > 0 ? mean(w7) / sd(w7) : null;
  rec.monotony = mono;
  if (mono > 2 && mean(w7) > 0) out.push({ cls: "warn", title: "Zu gleichförmige Woche", fx: { kind: "check", head: "Deine Woche ist zu gleichförmig", act: "Harte und wirklich ruhige Tage klarer trennen.", big: nf(mono, 1) }, text: `Monotonie ${nf(mono, 1)}: an allen Tagen ähnliche Belastung ohne klare Ruhetage.`, meta: "Ø Tagesbelastung ÷ Streuung der letzten 7 Tage, über 2 gilt als riskant" });
  const withZ = ws.filter((w) => w.zones && w.date >= addDays(today(), -56));
  const zt = withZ.reduce((a, w) => (w.zones.forEach((s, i) => a[i] += s), a), [0, 0, 0, 0, 0]), zs = zt.reduce((a, b) => a + b, 0);
  const efRecent = mean(runs.filter((w) => w.date >= addDays(today(), -28)).map((w) => w.ef));
  const efOld = mean(runs.filter((w) => w.date < addDays(today(), -28) && w.date >= addDays(today(), -84)).map((w) => w.ef));
  if (zs > 0) { rec.easyShare = (zt[0] + zt[1]) / zs * 100; rec.midShare = zt[2] / zs * 100; rec.hardShare = (zt[3] + zt[4]) / zs * 100; }
  if (zs > 0 && efRecent && efOld) {
    rec.efTrend = (efRecent / efOld - 1) * 100;
    out.push({ cls: rec.efTrend < 1 && rec.easyShare < 70 ? "warn" : "", title: "Intensität und Fortschritt", fx: { kind: "trend", name: "Laufökonomie", since: "8 Wochen gegen 8 davor", from: null, to: `${sg(rec.efTrend, 1)} %`, word: rec.efTrend >= 1 ? "besser" : rec.efTrend <= -1 ? "schlechter" : "stabil", good: rec.efTrend >= 1 ? 1 : rec.efTrend <= -1 ? -1 : 0, head: "Zu wenig lockeres Training", act: "Mehr Einheiten in Z2, Richtwert sind rund 80 % locker.", big: `${nf(rec.easyShare)} % locker` },
      text: `Letzte 8 Wochen: ${nf(rec.easyShare)} % locker, ${nf(rec.midShare)} % Tempo (Z3), ${nf(rec.hardShare)} % hart. Laufökonomie ${sg(rec.efTrend, 1)} % gegenüber den 8 Wochen davor.`,
      meta: `${withZ.length} Einheiten mit Pulsverlauf` });
  }
  const dec = ws.filter((w) => w.decoupling != null && (w.easyShare ?? 0) >= .7 && w.durationSec >= 45 * 60);
  const decNow = dec.filter((w) => w.date >= addDays(today(), -56)).map((w) => w.decoupling);
  if (decNow.length >= 3) {
    const m = median(decNow), before = median(dec.filter((w) => w.date < addDays(today(), -56)).map((w) => w.decoupling));
    rec.decoupling = m;
    out.push({ cls: m < 5 ? "solid" : "warn", title: "Aerobe Ausdauer", fx: { kind: "trend", name: "Tempoverlust", since: "2. Hälfte lockerer Einheiten, gegen vor 8 Wochen", from: before != null ? nf(before, 1) : null, to: `${nf(m, 1)} %`, word: m < 5 ? "gut" : "zu hoch", good: m < 5 ? 1 : -1, head: "Dir geht bei lockeren Einheiten die Ausdauer aus", act: "Mehr lange, lockere Einheiten.", big: `${nf(m, 1)} %` },
      text: `Bei lockeren Einheiten ab 45 min ${m <= 0 ? "bleibt dein Tempo je Herzschlag in der zweiten Hälfte gleich oder steigt leicht" : `sinkt dein Tempo je Herzschlag in der zweiten Hälfte um ${nf(m, 1)} %`}. ${m < 5 ? "Unter 5 %: Deine Grundlage trägt über diese Dauer." : "Über 5 %: Die Grundlage reicht für diese Dauer noch nicht, mehr lange lockere Einheiten helfen am meisten."}${before != null ? ` Vor 8 Wochen: ${nf(before, 1)} %.` : ""}`,
      meta: `Median aus ${decNow.length} Einheiten der letzten 8 Wochen, ohne die ersten 10 Minuten` });
  }
  return { out, rec, cond };
}

// ================= Leistung: steigungsbereinigt, Pace bei Puls, Bestleistungen =================
const PERF_D = [60, 180, 300, 600, 720, 1200, 1800, 3600];
const durLabel = (d) => d < 3600 ? `${d / 60} min` : `${d / 3600} h`;
const fmtClock = (sec) => { if (sec == null || !isFinite(sec)) return "–"; sec = Math.round(sec); const h = Math.floor(sec / 3600), m = Math.floor(sec % 3600 / 60), s = sec % 60; return h ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` : `${m}:${String(s).padStart(2, "0")}`; };
const CS_ZONES = [0, .78, .88, .95, 1.02, 1.15]; // Anteil der Critical Speed je Zonengrenze

// Beste Durchschnittsgeschwindigkeit je Dauer (gleitendes Fenster über 15-s-Werte) samt Ø Puls im Fenster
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
      if (i >= k - 1 && nulls <= Math.floor(k * .1)) {
        const avg = sum / (k - nulls);
        if (!best || avg > best.v) best = { v: avg, end: i };
      }
    }
    if (best) {
      const hs = h.slice(best.end - k + 1, best.end + 1);
      out[D] = { v: best.v, hr: mean(hs), id: w.id, date: w.date };
    }
  }
  return out;
}

// Pace bei festem Puls: lineare Regression Tempo ~ Puls im Bereich ±15 bpm, ab Minute 10.
// Nutzt das steigungsbereinigte Tempo, wenn vorhanden.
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

function aggregateBests(runs) {
  const agg = {};
  for (const w of runs) if (w.best) for (const [D, b] of Object.entries(w.best)) if (!agg[D] || b.v > agg[D].v) agg[D] = b;
  return agg;
}

// Critical Speed: Distanz = CS × Zeit + D′ über die Bestleistungen von 3 bis 30 min
function criticalSpeed(bests, hrMax) {
  const use = [180, 300, 600, 720, 1200, 1800].filter((d) => bests[d]);
  const hard = (d) => bests[d].hr && bests[d].hr >= (d <= 300 ? .86 : .84) * hrMax;
  if (use.length >= 3 && use.some((d) => d <= 300) && use.some((d) => d >= 720)) {
    const xs = use, ys = use.map((d) => bests[d].v * d), mx = mean(xs), my = mean(ys);
    let num = 0, den = 0; xs.forEach((x, i) => { num += (x - mx) * (ys[i] - my); den += (x - mx) ** 2; });
    const cs = num / den, dp = my - cs * mx;
    if (cs > 2 && cs < 6.5 && dp >= 30 && dp <= 600) {
      const hardN = use.filter(hard).length;
      return { cs, dprime: dp, method: "model", quality: hardN >= use.length - 1 ? "hoch" : hardN >= 2 ? "mittel" : "niedrig", used: use };
    }
  }
  const d = bests[1200] ? 1200 : bests[1800] ? 1800 : null;
  if (d) return { cs: bests[d].v * (d === 1200 ? .95 : .97), dprime: null, method: "estimate", quality: hard(d) ? "mittel" : "niedrig", used: [d] };
  return null;
}

function predictRaces(c) {
  if (!c) return null;
  const t5 = c.dprime != null ? (5000 - c.dprime) / c.cs : 5000 / (c.cs * 1.04);
  const riegel = (d) => t5 * Math.pow(d / 5000, 1.06);
  return { k5: t5, k10: riegel(10000), hm: riegel(21097.5) };
}

function bestKm(runs, k) {
  let best = null;
  for (const w of runs) {
    const s = w.splits; if (!s || s.length < k) continue;
    for (let i = 0; i + k <= s.length; i++) {
      const t = s.slice(i, i + k).reduce((a, x) => a + x.paceSec, 0);
      if (!best || t < best.t) best = { t, date: w.date, id: w.id };
    }
  }
  return best;
}

function perfAnalysis(P) {
  const runs = P.ws.filter((w) => w.sport === "run");
  for (const w of runs) w.best = w.drv ? (w.drv.best ? Object.fromEntries(Object.entries(w.drv.best).map(([D, b]) => [D, { ...b, id: w.id, date: w.date }])) : null) : bestEfforts(w);
  const hrMax = P.hr.byFam.run.value;
  // Referenzpuls dort, wo du tatsächlich läufst: Median der Ø-Pulse der letzten 90 Tage, ±10 bpm
  const mid = round5(median(runs.filter((w) => w.date > addDays(today(), -90)).map((w) => w.avgHr)) ?? .78 * hrMax);
  const refs = [mid - 10, mid, mid + 10];
  for (const w of runs) w.pah = Object.fromEntries(refs.map((r) => [r, w.drv ? w.drv.pah?.[r] ?? null : paceAtHr(w, r)]));
  const t = today();
  const within = (from, to) => runs.filter((w) => w.date > from && w.date <= to);
  const bests90 = aggregateBests(within(addDays(t, -90), t));
  const bestsAll = aggregateBests(runs);
  const bests42 = aggregateBests(within(addDays(t, -42), t));
  const cs = criticalSpeed(bests90, hrMax);
  const csThen = criticalSpeed(aggregateBests(within(addDays(t, -132), addDays(t, -42))), hrMax);
  const pred = predictRaces(cs), predThen = predictRaces(csThen);
  // Prognoseverlauf: je Woche aus den Bestleistungen der 90 Tage davor
  const trend = lastWeeks(20).map((wk) => {
    const end = [addDays(wk, 6), t].sort()[0];
    const c = criticalSpeed(aggregateBests(within(addDays(end, -90), end)), hrMax);
    return { wk, k10: predictRaces(c)?.k10 ?? null, cs: c?.cs ?? null };
  });
  const zonesPace = cs ? CS_ZONES.map((f) => f > 0 ? 1000 / (f * cs.cs) : null) : null;
  const kmBests = [1, 3, 5, 10].map((k) => ({ k, b: bestKm(runs, k) })).filter((x) => x.b);

  // Erkenntnis: Pace bei festem Puls
  const insights = [];
  const ref = refs[1];
  const now = median(runs.filter((w) => w.date > addDays(t, -28)).map((w) => w.pah[ref]));
  const then = median(runs.filter((w) => w.date <= addDays(t, -56) && w.date > addDays(t, -112)).map((w) => w.pah[ref]));
  const nNow = runs.filter((w) => w.date > addDays(t, -28) && w.pah[ref]).length;
  if (now && then && nNow >= 2) {
    const d = now - then;
    insights.push({ cls: d < -3 ? "solid" : d > 3 ? "warn" : "", title: `Pace bei ${ref} bpm`, fx: { kind: "trend", name: `Pace bei ${ref} bpm`, since: "gegen vor 2 bis 4 Monaten", from: fmtPace(then), to: `${fmtPace(now)} /km`, word: d < -3 ? "schneller" : d > 3 ? "langsamer" : "stabil", good: d < -3 ? 1 : d > 3 ? -1 : 0, head: "Du läufst bei gleichem Puls langsamer", act: "Mehr lockere Umfänge, Ermüdung im Blick behalten.", big: `+${nf(d)} s/km` },
      text: `Bei ${ref} bpm läufst du aktuell ${fmtPace(now)} /km, vor 2–4 Monaten waren es ${fmtPace(then)} /km (${d < 0 ? "−" : "+"}${nf(Math.abs(d))} s). ${d < -3 ? "Deine aerobe Leistungsfähigkeit steigt." : d > 3 ? "Bei gleichem Puls bist du langsamer. Häufige Gründe: Ermüdung, Hitze oder weniger Grundlagenvolumen." : "Stabil."}`,
      meta: `Steigungsbereinigt, Median aus ${nNow} Läufen der letzten 4 Wochen. ${ref} bpm ist dein üblicher Laufpuls (Median der letzten 90 Tage, auf 5 gerundet)` });
  }
  if (cs) insights.push({ cls: cs.quality === "hoch" ? "solid" : "", title: "Schwellentempo", fx: { kind: "trend", name: "Schwellentempo", since: csThen ? "gegen vor 6 Wochen" : "letzte 90 Tage", from: csThen ? fmtPace(1000 / csThen.cs) : null, to: `${fmtPace(1000 / cs.cs)} /km`, word: !csThen ? "aktuell" : cs.cs > csThen.cs * 1.01 ? "schneller" : cs.cs < csThen.cs * .99 ? "langsamer" : "stabil", good: !csThen ? 0 : cs.cs > csThen.cs * 1.01 ? 1 : cs.cs < csThen.cs * .99 ? -1 : 0 },
    text: `Deine Critical Speed liegt bei ${fmtPace(1000 / cs.cs)} /km. Das entspricht etwa dem Tempo, das du 30–40 Minuten durchhalten kannst.${csThen ? ` Vor 6 Wochen: ${fmtPace(1000 / csThen.cs)} /km.` : ""}`,
    meta: cs.method === "model" ? `Modell aus deinen Bestleistungen über ${cs.used.map(durLabel).join(", ")} (letzte 90 Tage), Aussagekraft ${cs.quality}` : `Geschätzt aus deiner besten ${durLabel(cs.used[0])}-Leistung, Aussagekraft ${cs.quality}` });
  return { refs, bests90, bestsAll, bests42, cs, csThen, pred, predThen, trend, zonesPace, kmBests, insights };
}


const BACK = { runMaxKm: 6, runMinPaceSec: 420, hardOnBike: true };

// ================= Trainingsempfehlung =================
function recommend(P, R, I) {
  const { ws, series, hr } = P, rec = I.rec, t = today();
  const last = series[series.length - 1];
  const recoveryDays = rec.recoveryDays ?? 2;
  const lastHard = [...ws].reverse().find((w) => w.isHard);
  const daysSinceHard = lastHard ? diffDays(t, lastHard.date) : 99;
  const wk = weekKey(t);
  const thisWeek = ws.filter((w) => weekKey(w.date) === wk);
  const hardThisWeek = thisWeek.filter((w) => w.isHard).length;
  const doneToday = ws.filter((w) => w.date === t);
  const recent56 = ws.filter((w) => w.date >= addDays(t, -56));
  const durOf = (s, q) => quantile(recent56.filter((w) => w.sport === s).map((w) => w.durationSec / 60), q);
  const z = { run: hr.zoneBpm("run"), bike: hr.zoneBpm("bike") };
  const zr = (fam, a, b) => `${z[fam][a]}–${z[fam][b]} bpm`;
  const csv = P.perf?.cs?.cs;
  const pr = (lo, hi) => csv ? ` bzw. ${fmtPace(1000 / (hi * csv))}–${fmtPace(1000 / (lo * csv))} /km` : "";

  // Wochenziel: Belastung halten bzw. moderat steigern (ACWR 0,8–1,3)
  const ctlWeek = last.ctl * 7;
  let factor = 1.08, weekMode = "Aufbau";
  if (R.acwr > 1.3 || last.tsb < -25 || rec.adaptation === "warn") { factor = .7; weekMode = "Entlastung"; }
  else if (rec.monotony > 2) { factor = 1; weekMode = "Halten"; }
  const weekTarget = Math.max(ctlWeek * factor, 1);
  const weekDone = thisWeek.reduce((s, w) => s + w.load, 0);
  const daysLeft = 7 - ((new Date().getDay() + 6) % 7);

  // Laufumfang: nicht mehr als +10 % gegenüber dem 4-Wochen-Schnitt
  const runKm = (from, to) => ws.filter((w) => w.sport === "run" && w.date >= from && w.date < to).reduce((s, w) => s + (w.distanceM || 0), 0) / 1000;
  const runKm4 = runKm(addDays(wk, -28), wk) / 4, runKmNow = runKm(wk, addDays(wk, 7));
  const runCap = runKm4 * 1.1;

  // Welche Sportart? Beinbelastung durch Laufen der letzten 3 Tage und Laufumfang der Woche
  const run3 = ws.filter((w) => w.sport === "run" && w.date >= addDays(t, -2)).reduce((s, w) => s + w.load, 0);
  const all3 = ws.filter((w) => w.date >= addDays(t, -2)).reduce((s, w) => s + w.load, 0);
  const runHeavy = runKm4 > 0 && runKmNow >= runCap * .9 || (all3 > 0 && run3 / all3 > .7 && run3 > 0);
  const hard14 = ws.filter((w) => w.isHard && w.date >= addDays(t, -14));
  const hardRunShare = hard14.length ? hard14.filter((w) => SPORTS[w.sport].fam === "run").length / hard14.length : 0;
  const weekend = [0, 6].includes(new Date().getDay());

  let s;
  const why = [];
  if (doneToday.length) {
    s = { kind: "done", sport: null, what: "Heute schon trainiert", how: `${doneToday.map((w) => `${SPORTS[w.sport].label} ${fmtDur(w.durationSec)}`).join(", ")}. Regeneration steht jetzt im Vordergrund.`, color: "--other" };
  } else if (R.level === 0) {
    s = { kind: "rest", sport: null, what: "Ruhetag", how: "Höchstens 20–30 min Spaziergang oder lockeres Ausrollen unter " + z.bike[1] + " bpm.", color: "--other" };
    why.push("Deine Erholungssignale sind heute klar negativ.");
  } else {
    const tooMuchHard = (rec.hardShare ?? 0) > 20;
    const canHard = R.level >= 2 && daysSinceHard >= recoveryDays && hardThisWeek < 2 && weekMode !== "Entlastung" && !tooMuchHard;
    if (canHard) {
      const fam = BACK.hardOnBike || runHeavy || hardRunShare > .5 ? "bike" : "run";
      const sport = fam === "run" ? "run" : "indoor";
      let what, how;
      if ((rec.midShare ?? 0) > 25) { what = "Schwellenintervalle"; how = `4 × 8 min in Z4 (${zr(fam, 3, 4)}${fam === "run" ? pr(.97, 1.0) : ""}), 3 min locker dazwischen. Ein- und Auslaufen je 15 min in Z2 (${zr(fam, 1, 2)}).`; why.push(`Du verbringst ${nf(rec.midShare)} % der Zeit in Z3. Gezielte Schwellenarbeit bringt mehr als weiteres Tempo „dazwischen“.`); }
      else if ((rec.easyShare ?? 0) >= 75 && (rec.efTrend ?? 0) < 1.5) { what = "VO₂max-Intervalle"; how = `5 × 3 min in Z5 (ab ${z[fam][4]} bpm${fam === "run" ? pr(1.05, 1.1) : ""}), 3 min locker dazwischen. Ein- und Auslaufen je 15 min in Z2.`; why.push(`Viel Grundlage (${nf(rec.easyShare)} % locker), aber die Ökonomie stagniert. Ein kurzer, harter Reiz fehlt.`); }
      else { what = fam === "run" ? "Tempodauerlauf" : "Sweet-Spot-Intervalle"; how = fam === "run" ? `20–30 min am oberen Ende von Z3 bis Z4 (${z.run[2] + 8}–${z.run[3] + 5} bpm${pr(.9, .95)}), davor und danach 15 min Z2.` : `3 × 12 min bei ${z.bike[2] + 5}–${z.bike[3] + 3} bpm, 4 min locker dazwischen.`; why.push(rec.easyShare != null ? `Deine Intensitätsverteilung passt (${nf(rec.easyShare)} % locker). Eine Tempo-Einheit hält die Entwicklung am Laufen.` : "Noch keine Zonendaten, daher eine moderate Tempo-Einheit."); }
      s = { kind: "hard", sport, what: `${what} · ${SPORTS[sport].label}`, how, color: SPORTS[sport].color };
      if (BACK.hardOnBike) why.push("Intensität auf dem Rad: Schnelle Läufe belasten deinen unteren Rücken, Radfahren nicht.");
      why.push(`Letzte harte Einheit vor ${daysSinceHard >= 99 ? "über zwei Wochen" : daysSinceHard + " Tagen"}. Du brauchst laut deinem Ruhepuls ${recoveryDays} Tag${recoveryDays > 1 ? "e" : ""} zur Erholung.`);
      if (fam === "bike" && runHeavy) why.push("Die Laufbelastung der letzten Tage ist hoch, auf dem Rad schonst du die Beine.");
      if (rec.shortSleepPenalty && R.sleepDelta != null && R.sleepDelta <= -45) why.push(`Achtung: Nach kurzen Nächten ist deine Laufökonomie im Schnitt ${nf(rec.shortSleepPenalty, 1)} % schlechter. Heute auf dem Rad oder später verschieben.`);
    } else {
      const long = weekend && R.level >= 2 && weekMode !== "Entlastung";
      // Lange Einheiten aufs Rad: ab 7–8 km Laufen reagiert der Rücken
      const sport = long ? "ride" : runHeavy ? (weekend ? "ride" : "indoor") : (daysSinceHard <= 1 ? (weekend ? "ride" : "indoor") : "run");
      const fam = SPORTS[sport].fam;
      const base = durOf(sport, .5) ?? (fam === "run" ? 45 : 60), lng = durOf(sport, .8) ?? base * 1.5;
      const runCapMin = BACK.runMaxKm * BACK.runMinPaceSec / 60;
      const mins = long ? round5(Math.min(lng * 1.1, 240)) : round5(Math.max(30, Math.min(fam === "run" ? runCapMin : 999, R.level === 1 ? base * .75 : base)));
      const runTxt = fam === "run" ? ` Höchstens ${BACK.runMaxKm} km und nicht schneller als ${fmtPace(BACK.runMinPaceSec)} /km. Steigt der Puls über ${z.run[2]} bpm, 1 min gehen und dann weiterlaufen.` : "";
      s = { kind: long ? "long" : "easy", sport, what: `${long ? "Lange Grundlage" : "Lockere Grundlage"} · ${SPORTS[sport].label}`,
        how: `${mins} min in Z2 (${zr(fam, 1, 2)}).${runTxt}${long ? " Gleichmäßig, bei Anstiegen Tempo rausnehmen statt Puls hochzutreiben." : fam === "run" ? "" : " Du solltest dich dabei problemlos unterhalten können."}`, color: SPORTS[sport].color };
      if (long) why.push("Lange Grundlage auf dem Rad: Beim Laufen reagiert dein Rücken ab 7–8 km.");
      if (R.level === 1) why.push("Die Erholungssignale sprechen heute gegen hohe Intensität.");
      if (daysSinceHard < recoveryDays) why.push(`Letzte harte Einheit vor ${daysSinceHard} Tag${daysSinceHard === 1 ? "" : "en"}, du brauchst im Schnitt ${recoveryDays} Tag${recoveryDays > 1 ? "e" : ""} zur Erholung.`);
      if (hardThisWeek >= 2) why.push("Diese Woche hattest du schon zwei harte Einheiten, mehr bringt selten mehr.");
      if (weekMode === "Entlastung") why.push("Entlastungswoche: Belastung zuletzt zu stark gestiegen.");
      if (tooMuchHard) why.push(`${nf(rec.hardShare)} % deiner Trainingszeit der letzten 8 Wochen lagen in Z4–Z5. Das ist zu viel, mehr Grundlage bringt jetzt den größeren Fortschritt.`);
      if (runHeavy && fam === "bike") why.push("Laufumfang der Woche ist fast am Limit (+10 % zum Schnitt), deshalb Rad.");
      if (long) why.push(`Wochenende: Deine längeren Einheiten dieser Sportart dauern ${round5(lng)} min.`);
    }
  }

  // Ausblick: harte Tage im Abstand deiner Erholungszeit
  const outlook = [];
  let lastHardOffset = s?.kind === "hard" ? 0 : daysSinceHard >= 99 ? -99 : -daysSinceHard, hardCount = hardThisWeek + (s?.kind === "hard" ? 1 : 0);
  for (let i = 1; i <= 3; i++) {
    const d = addDays(t, i), wd = new Date(d + "T12:00:00").getDay();
    if (wd === 1) hardCount = 0;
    let txt;
    if (weekMode === "Entlastung") txt = i === 2 ? "Ruhetag" : "Locker Z1–Z2";
    else if (i - lastHardOffset >= recoveryDays && hardCount < 2 && i > 1) { txt = BACK.hardOnBike ? "Qualität auf dem Rad" : "Qualitätseinheit möglich"; lastHardOffset = i; hardCount++; }
    else if (i - lastHardOffset === 1 && lastHardOffset >= 0) txt = "Locker oder Ruhetag";
    else txt = [0, 6].includes(wd) ? "Lange Grundlage" : "Grundlage Z2";
    outlook.push({ d, txt });
  }

  // Wochen- und Langfrist-Empfehlungen
  const recs = [];
  recs.push({ b: `Wochenziel ${weekMode}: ${nf(weekDone)} von ${nf(weekTarget)} Belastungspunkten`,
    s: weekDone >= weekTarget ? "Ziel erreicht. Restliche Tage locker oder frei." : `Noch ${nf(weekTarget - weekDone)} Punkte in ${daysLeft} Tag${daysLeft > 1 ? "en" : ""}.`,
    m: weekMode === "Aufbau" ? "Ziel: 8 % über deinem Fitnessniveau" : weekMode === "Entlastung" ? "Ziel: 30 % unter deinem Fitnessniveau" : "Ziel: Fitnessniveau halten", pct: Math.min(1, weekDone / weekTarget) });
  if (runKm4 > 0) recs.push({ b: `Laufumfang: ${nf(runKmNow, 1)} von max. ${nf(runCap, 1)} km`, s: runKmNow > runCap ? "Über der 10-%-Grenze. Weitere Einheiten auf dem Rad statt laufend." : "Mehr als 10 % pro Woche erhöht das Verletzungsrisiko für Sehnen und Knochen.", m: `4-Wochen-Schnitt ${nf(runKm4, 1)} km`, pct: Math.min(1, runKmNow / runCap) });
  if (rec.easyShare != null) recs.push({ b: rec.easyShare < 75 ? "Mehr locker, weniger mittel" : "Intensitätsverteilung passt",
    s: rec.easyShare < 75 ? `Nur ${nf(rec.easyShare)} % deiner Zeit sind locker. Lockere Einheiten konsequent unter ${z.run[2]} bpm (Laufen) bzw. ${z.bike[2]} bpm (Rad) halten.` : `${nf(rec.easyShare)} % locker, ${nf(rec.hardShare)} % hart. So weitermachen.`, m: "Letzte 8 Wochen, Richtwert rund 80 % locker" });
  recs.push({ b: `Rücken: Läufe bis ${BACK.runMaxKm} km, nicht schneller als ${fmtPace(BACK.runMinPaceSec)} /km`, s: "Intensität und lange Einheiten aufs Rad. Laufumfang um höchstens 0,5 km pro Woche steigern, und nur, wenn der Rücken an den Folgetagen ruhig bleibt.", m: "Aus deinen Angaben zu Beschwerden nach langen oder schnellen Läufen" });
  const lastRuns = ws.filter((w) => w.sport === "run" && w.date >= addDays(t, -14));
  const over = lastRuns.filter((w) => (w.distanceM || 0) / 1000 > BACK.runMaxKm + .3 || (paceOf(w) || 999) < BACK.runMinPaceSec - 10);
  if (over.length) recs.push({ b: `${over.length} ${over.length === 1 ? "Lauf" : "Läufe"} der letzten 2 Wochen über der Rücken-Grenze`, s: over.map((w) => `${fmtDate(w.date)}: ${nf(w.distanceM / 1000, 1)} km, ${fmtPace(paceOf(w))} /km`).join(" · "), m: "Distanz über " + BACK.runMaxKm + " km oder Pace schneller als " + fmtPace(BACK.runMinPaceSec) + " /km" });
  if (rec.recoveryDays) recs.push({ b: `Mindestens ${rec.recoveryDays} Tag${rec.recoveryDays > 1 ? "e" : ""} zwischen harten Einheiten`, s: "So lange braucht dein Ruhepuls, um nach harten Tagen wieder auf Normalniveau zu kommen.", m: "Aus deinen Ruhepulsdaten abgeleitet" });
  if (rec.shortSleepPenalty) recs.push({ b: "Harte Läufe nicht nach kurzen Nächten", s: `Nach kurzem Schlaf bist du im Schnitt ${nf(rec.shortSleepPenalty, 1)} % unökonomischer. Harte Einheiten dann aufs Rad legen oder verschieben.`, m: "Aus deinen Lauf- und Schlafdaten abgeleitet" });
  if (rec.rhrPenalty) recs.push({ b: "Morgens den Ruhepuls prüfen", s: `Bei erhöhtem Ruhepuls läufst du ${nf(rec.rhrPenalty, 1)} % unökonomischer. Das ist dein verlässlichstes Signal, eine harte Einheit zu tauschen.`, m: "Aus deinen Lauf- und Ruhepulsdaten abgeleitet" });
  if (rec.monotony > 2) recs.push({ b: "Klare Ruhetage einbauen", s: "Deine Woche ist zu gleichförmig. Ein kompletter Ruhetag senkt das Überlastungsrisiko stärker als zwei halbe.", m: `Monotonie ${nf(rec.monotony, 1)}` });
  return { s, why, outlook, recs, z };
}


// ---------- Heute ----------
function viewTrainOverview() {
  const s = REC.s;
  document.getElementById("view").innerHTML = `
  <div class="heute">
    <section>
      <div class="state">${(STATUS || R).state[0]}</div>
      <p class="state-sub">${(STATUS || R).state[1]}</p>
      <ul class="reasons">${(STATUS || R).reasons.map(([c, t]) => `<li class="${c}">${t}</li>`).join("")}</ul>
      <div class="stats">
        <div class="stat"><b>${R.rhr ?? "–"}</b><span>Ruhepuls${R.rhrDelta != null ? ` ${sg(R.rhrDelta)}` : ""}</span></div>
        <div class="stat"><b>${fmtH(R.sleep)}</b><span>Schlaf${R.sleepDelta != null ? ` ${sg(R.sleepDelta)} min` : ""}</span></div>
        <div class="stat"><b>${sg(R.last.tsb)}</b><span>${term("form", "Form")}</span></div>
        <div class="stat"><b>${nf(R.acwr, 2)}</b><span>${term("acwr", "Belastungs&shy;verhältnis")}</span></div>
      </div>
      ${R.dRef && R.dRef !== today() ? `<p class="note">Tageswerte vom ${fmtDate(R.dRef)}, die Uhr hat heute noch nicht synchronisiert.</p>` : ""}
      ${!R.hasDayData ? `<p class="note">Noch zu wenig Schlaf- und Ruhepulsdaten. Die Empfehlung beruht nur auf der Trainingsbelastung.</p>` : ""}
    </section>
    <section>
      <div class="sechead"><h2>Empfehlung für heute</h2></div>
      <div class="panel">
        <div class="session" style="border-left-color:var(${s.color})">
          <div class="what">${s.what}</div>
          <p class="how">${s.how}</p>
          ${REC.why.length ? `<ul class="why">${REC.why.map((w) => `<li>${w}</li>`).join("")}</ul>` : ""}
        </div>
        <div class="outlook">${REC.outlook.map((o) => `<div><b>${fmtDate(o.d, { weekday: "short" })}</b>${o.txt}</div>`).join("")}</div>
      </div>
    </section>
  </div>
  <section>
    <div class="sechead"><h2>Deine Leitplanken</h2></div>
    <p class="lead">Aus deinen eigenen Daten abgeleitet, nicht aus Standardtabellen.</p>
    <div class="panel"><ul class="recs">${REC.recs.map((r) => `<li><b>${r.b}</b>${r.pct != null ? `<div class="meter" role="img" aria-label="${nf(r.pct * 100)} %"><i style="width:${r.pct * 100}%"></i></div>` : ""}<span>${r.s}</span><small>${r.m}</small></li>`).join("")}</ul></div>
  </section>
  <section>
    <div class="sechead"><h2>Deine Pulszonen</h2></div>
    <div class="panel tablewrap"><table>
      <thead><tr><th>Zone</th><th class="num">Puls Laufen</th><th class="num">Puls Rad</th>${P.perf.zonesPace ? `<th class="num">Pace Laufen</th>` : ""}</tr></thead>
      <tbody>${ZONES.map((zn, i) => { const zp = P.perf.zonesPace; const pace = !zp ? "" : i === 0 ? `ab ${fmtPace(zp[1])}` : i === 4 ? `unter ${fmtPace(zp[4])}` : `${fmtPace(zp[i + 1])}–${fmtPace(zp[i])}`; return `<tr><td><span class="dot" style="background:var(--z${i + 1})"></span>${zn}</td><td class="num">${REC.z.run[i]}–${REC.z.run[i + 1]}</td><td class="num">${REC.z.bike[i]}–${REC.z.bike[i + 1]}</td>${zp ? `<td class="num">${pace}</td>` : ""}</tr>`; }).join("")}</tbody>
    </table>${P.perf.zonesPace ? `<p class="note">Pace-Zonen aus deiner Critical Speed (${fmtPace(1000 / P.perf.cs.cs)} /km), steigungsbereinigt zu verstehen.</p>` : ""}<p class="note">${hrNote()}</p></div>
  </section>
  <section>
    <div class="sechead"><h2>Diese Woche</h2></div>
    <p class="lead">Seit Montag, verglichen mit dem Schnitt der vier Wochen davor.</p>
    <div class="panel tablewrap"><table id="tWeek"></table></div>
  </section>`;
  drawWeek();
}

function hrNote() {
  const h = P.hr;
  return `Max. Puls Laufen ${h.byFam.run.value}${h.byFam.run.own ? "" : "*"}, Rad ${h.byFam.bike.value}${h.byFam.bike.own ? "" : "*"} bpm: höchster geglätteter Wert (15 s) aus ${h.global.n} Einheiten der letzten 2 Jahre, der von einer zweiten Einheit bestätigt wird.`
    + (h.byFam.run.own && h.byFam.bike.own ? "" : " * unter 8 Einheiten dieser Sportart, daher sportartübergreifend.")
    + (h.globalRest ? ` Ruhepuls: Median der Nachtwerte der letzten 30 Tage, aktuell ${nf(h.restAt(today()))} bpm.` : " Keine Ruhepuls-Daten, Belastung mit 60 bpm geschätzt.")
    + " Nie ausgereizter Maximalpuls lässt die Zonen zu niedrig ausfallen.";
}

function drawWeek() {
  const wk = weekKey(today()), prev = [1, 2, 3, 4].map((i) => addDays(wk, -7 * i));
  const agg = (list) => { const r = {}; for (const w of list) { const s = r[w.sport] ||= { n: 0, sec: 0, m: 0, load: 0 }; s.n++; s.sec += w.durationSec; s.m += w.distanceM || 0; s.load += w.load; } return r; };
  const cur = agg(P.ws.filter((w) => weekKey(w.date) === wk)), past = agg(P.ws.filter((w) => prev.includes(weekKey(w.date))));
  const delta = (c, p) => { if (!p) return ""; const d = (c - p) / p * 100; return ` <span class="${d >= 0 ? "up" : "down"}">${sg(d)} %</span>`; };
  const rows = Object.keys(SPORTS).filter((k) => cur[k] || past[k]).map((k) => {
    const c = cur[k] || { n: 0, sec: 0, m: 0, load: 0 }, p = past[k] || { n: 0, sec: 0, m: 0, load: 0 };
    return `<tr><td><span class="dot" style="background:var(${SPORTS[k].color})"></span>${SPORTS[k].label}</td><td class="num">${c.n}</td>
      <td class="num">${fmtDur(c.sec)}${delta(c.sec, p.sec / 4)}</td><td class="num">${c.m || p.m ? `${nf(c.m / 1000, 1)} km${delta(c.m, p.m / 4)}` : "–"}</td><td class="num">${nf(c.load)}${delta(c.load, p.load / 4)}</td></tr>`;
  }).join("");
  document.getElementById("tWeek").innerHTML = `<thead><tr><th>Sportart</th><th class="num">Anz.</th><th class="num">Zeit</th><th class="num">Distanz</th><th class="num">Belastung</th></tr></thead><tbody>${rows || `<tr><td colspan="5" class="muted">Keine Einheiten in den letzten fünf Wochen.</td></tr>`}</tbody>`;
}

// ---------- Einheiten ----------
function viewList() {
  const present = Object.keys(SPORTS).filter((k) => P.ws.some((w) => w.sport === k));
  const list = P.ws.filter((w) => currentFilter === "all" || w.sport === currentFilter).slice().reverse().slice(0, 150);
  const groups = [];
  for (const w of list) { const k = weekKey(w.date); let g = groups[groups.length - 1]; if (!g || g.k !== k) groups.push(g = { k, items: [] }); g.items.push(w); }
  document.getElementById("view").innerHTML = `
    <div class="chips" role="group" aria-label="Sportart filtern">${[["all", "Alle"], ...present.map((k) => [k, SPORTS[k].label])].map(([k, l]) => `<button class="chip" data-k="${k}" aria-pressed="${k === currentFilter}">${l}</button>`).join("")}</div>
    ${groups.map((g) => `<div class="weekhead"><span>Woche ab ${fmtDate(g.k, { day: "numeric", month: "long" })}</span><span>${fmtDur(g.items.reduce((s, w) => s + w.durationSec, 0))} · ${nf(g.items.reduce((s, w) => s + w.load, 0))} Punkte</span></div>
      <div class="list">${g.items.map(rowHtml).join("")}</div>`).join("")}`;
  document.querySelectorAll(".chip").forEach((b) => b.onclick = () => { currentFilter = b.dataset.k; renderTrain("einheiten"); });
}
function intensityLabel(w) {
  if (w.easyShare == null) return "";
  return w.isHard ? "Hart" : w.easyShare >= .8 ? "Locker" : "Mittel";
}
function rowHtml(w) {
  return `<a class="row" href="#einheit/${w.id}">
    <span class="ic" style="background:var(${SPORTS[w.sport].color})"></span>
    <span><span class="t">${SPORTS[w.sport].label}${intensityLabel(w) ? ` · ${intensityLabel(w)}` : ""}</span><br>
      <span class="s">${fmtDate(w.date, { weekday: "short", day: "2-digit", month: "2-digit" })} · ${fmtDur(w.durationSec)}${w.distanceM ? ` · ${nf(w.distanceM / 1000, 1)} km` : ""}${w.avgHr ? ` · Ø ${w.avgHr} bpm` : ""}</span></span>
    <span class="r"><b>${nf(w.load)}</b><small>Belastung</small></span></a>`;
}

// ---------- Detail ----------
function viewDetail(w) {
  fetchWorkoutSeries(w); // Verläufe erst jetzt laden; zeichnet die Ansicht neu, sobald sie da sind
  document.getElementById("title").textContent = `${SPORTS[w.sport].label} · ${fmtDate(w.date)}`;
  const fam = SPORTS[w.sport].fam, isRun = fam === "run";
  const day = P.days[w.date] || {}, bR = baseline(P.days, w.date, "rhr"), bS = baseline(P.days, w.date, "sleepMin");
  const similar = P.ws.filter((x) => x.id !== w.id && x.sport === w.sport && x.date >= addDays(w.date, -180) && x.date <= addDays(w.date, 30)
    && Math.abs(x.durationSec / w.durationSec - 1) <= .3 && Math.abs((x.easyShare ?? .5) - (w.easyShare ?? .5)) <= .35);
  const cmp = (f) => median(similar.map(f));
  const idx = P.ws.indexOf(w), prev = P.ws[idx - 1], next = P.ws[idx + 1];
  const zt = w.zones ? w.zones.reduce((a, b) => a + b, 0) : 0;

  // Einordnung aus kombinierten Daten
  const v = [];
  if (w.zones) v.push(w.isHard ? `Harte Einheit: ${nf((w.zones[3] + w.zones[4]) / zt * 100)} % der Zeit in Z4–Z5.` : w.easyShare >= .8 ? `Saubere Grundlageneinheit: ${nf(w.easyShare * 100)} % in Z1–Z2.` : `Mischeinheit: ${nf(w.zones[2] / zt * 100)} % in Z3. Für Grundlage zu hart, für einen echten Reiz zu locker.`);
  else if (w.avgHr) v.push(`Ø Puls bei ${nf(w.avgHr / w.hrMaxUsed * 100)} % deines Maximalpulses.`);
  if (w.efRes != null) v.push(`Laufökonomie ${sg(w.efRes, 1)} % gegenüber deinem Trend${Math.abs(w.efRes) >= 3 ? (w.efRes > 0 ? ", ein klar guter Tag." : ", deutlich unter Normalform.") : "."}`);
  if (w.sport === "run" && ((w.distanceM || 0) / 1000 > BACK.runMaxKm + .3 || (paceOf(w) || 999) < BACK.runMinPaceSec - 10)) v.push(`Über deiner Rücken-Grenze (${BACK.runMaxKm} km, ${fmtPace(BACK.runMinPaceSec)} /km). Achte in den nächsten zwei Tagen auf den unteren Rücken.`);
  if (w.decoupling != null) v.push(`Entkopplung ${nf(w.decoupling, 1)} %: ${w.decoupling < 5 ? "Tempo und Puls blieben bis zum Ende stabil." : w.decoupling < 10 ? "In der zweiten Hälfte kostete das Tempo spürbar mehr Puls." : "Deutlicher Leistungsabfall in der zweiten Hälfte, für diese Dauer fehlt noch Grundlage oder die Einheit war zu schnell begonnen."}`);
  const cond = [];
  if (day.rhr && bR && day.rhr - bR.m >= Math.max(3, bR.spread)) cond.push(`erhöhtem Ruhepuls (${sg(day.rhr - bR.m)} bpm)`);
  if (day.sleepMin && bS && day.sleepMin - bS.m <= -45) cond.push(`kurzer Nacht (${fmtH(day.sleepMin)})`);
  if (w.tsbBefore != null && w.tsbBefore < -15) cond.push(`hoher Ermüdung (Form ${sg(w.tsbBefore)})`);
  if (cond.length) v.push(`Gestartet mit ${cond.join(", ")}${w.efRes != null && w.efRes < -2 ? ", das erklärt die schwächere Ökonomie." : "."}`);
  else if (day.rhr || day.sleepMin) v.push("Erholungswerte am Morgen waren normal.");
  const simHr = cmp((x) => x.avgHr), simSpeed = cmp(speedOf);
  if (similar.length >= 3 && w.avgHr && simHr && speedOf(w) && simSpeed) {
    const dh = w.avgHr - simHr, dsp = (speedOf(w) / simSpeed - 1) * 100;
    v.push(`Gegenüber dem Median von ${similar.length} ähnlichen Einheiten der letzten 6 Monate: ${sg(dsp, 1)} % Tempo bei ${sg(dh)} bpm Puls.`);
  }

  const kpi = (b, s) => `<div><b>${b}</b><span>${s}</span></div>`;
  const gapKm = (x) => { if (!w.gapSeries || !x.cumSec) return null; const from = x.cumSec - x.paceSec; const v = mean(w.gapSeries.filter(([t]) => t >= from && t < x.cumSec).map(([, s]) => s)); return v ? 1000 / v : null; };
  const hasGap = isRun && w.gapSeries && w.splits?.some((x) => x.cumSec);
  document.getElementById("view").innerHTML = `
    <section>
      <div class="kpis">
        ${kpi(fmtDur(w.durationSec), "Dauer")}
        ${kpi(w.distanceM ? nf(w.distanceM / 1000, 2) + " km" : "–", "Distanz")}
        ${kpi(tempoTxt(w), isRun ? "Ø Pace" : "Ø Tempo")}
        ${isRun && w.gapSpeed ? kpi(fmtPace(1000 / w.gapSpeed) + " /km", "Pace steigungsbereinigt") : ""}
        ${kpi(w.avgHr ? `${w.avgHr}` : "–", `Ø Puls${w.maxHr ? `, max ${w.maxHr}` : ""}`)}
        ${kpi(nf(w.load), term("load", "Belastung"))}
        ${kpi(w.te ? nf(w.te, 1) : "–", term("te", "Trainingseffekt"))}
        ${w.ascentM ? kpi(nf(w.ascentM) + " m", "Anstieg") : ""}
        ${isRun && w.cadence ? kpi(nf(w.cadence), "Kadenz (Schritte/min)") : ""}
        ${w.vo2max ? kpi(nf(w.vo2max), "VO₂max") : ""}
        ${w.decoupling != null ? kpi(nf(w.decoupling, 1) + " %", term("decoupling", "Entkopplung")) : ""}
        ${w.kcal ? kpi(nf(w.kcal), "kcal") : ""}
      </div>
      <p class="verdict">${v.join(" ")}</p>
    </section>
    <section>
      <div class="sechead"><h2>Pulsverlauf</h2></div>
      ${w.hrSeries ? `<div class="chartbox tall"><canvas id="cHr" aria-label="Pulsverlauf über die Dauer der Einheit mit Pulszonen"></canvas></div>` : (w.hasSeries && !w._seriesError ? `<p class="muted">Pulsverlauf wird geladen …</p>` : w._seriesError ? `<p class="muted">Pulsverlauf konnte nicht geladen werden. Später erneut öffnen.</p>` : `<p class="muted">Kein Pulsverlauf für diese Einheit vorhanden${w.hrBins ? " (wird beim nächsten Sync nachgeladen)" : ""}.</p>`)}
    </section>
    ${w.zones ? `<section><div class="sechead"><h2>Zeit in Zonen</h2></div><div class="chartbox"><canvas id="cWZones"></canvas></div></section>` : ""}
    ${w.splits && w.splits.length >= 2 ? `<section><div class="sechead"><h2>Kilometer</h2></div>
      <div class="chartbox"><canvas id="cSplits"></canvas></div>
      <div class="panel tablewrap" style="margin-top:12px"><table><thead><tr><th>km</th><th class="num">${isRun ? "Pace" : "Tempo"}</th>${hasGap ? `<th class="num">bereinigt</th>` : ""}<th class="num">Ø Puls</th>${isRun ? `<th class="num">Kadenz</th>` : ""}<th class="num">Zeit gesamt</th></tr></thead><tbody>
      ${w.splits.map((x) => `<tr><td>${x.km}</td><td class="num">${isRun ? fmtPace(x.paceSec) + " /km" : nf(3600 / x.paceSec, 1) + " km/h"}</td>${hasGap ? `<td class="num">${fmtPace(gapKm(x))}</td>` : ""}<td class="num">${x.hr ?? "–"}</td>${isRun ? `<td class="num">${x.cadence ?? "–"}</td>` : ""}<td class="num">${x.cumSec ? fmtDur(x.cumSec) : "–"}</td></tr>`).join("")}
      </tbody></table><p class="note">Nur volle Kilometer.${hasGap ? " „Bereinigt“: Pace auf flache Strecke umgerechnet." : ""}</p></div></section>` : ""}
    <section class="grid2">
      <div>
        <div class="sechead"><h2>Zustand am Tag</h2></div>
        <div class="panel tablewrap"><table><thead><tr><th>Wert</th><th class="num">Am Tag</th><th class="num">Dein Basiswert</th></tr></thead><tbody>
          <tr><td>Ruhepuls</td><td class="num">${day.rhr ? day.rhr + " bpm" : "–"}</td><td class="num">${bR ? nf(bR.m) + " bpm" : "–"}</td></tr>
          <tr><td>Schlaf der Nacht davor</td><td class="num">${fmtH(day.sleepMin)}</td><td class="num">${bS ? fmtH(bS.m) : "–"}</td></tr>
          <tr><td>Tiefschlaf</td><td class="num">${fmtH(day.deepMin)}</td><td class="num">–</td></tr>
          <tr><td>Form vor der Einheit</td><td class="num">${sg(w.tsbBefore)}</td><td class="num">–</td></tr>
        </tbody></table></div>
      </div>
      <div>
        <div class="sechead"><h2>Ähnliche Einheiten</h2></div>
        ${similar.length >= 3 ? `<div class="panel tablewrap"><table><thead><tr><th>Kennzahl</th><th class="num">Diese</th><th class="num">Median (${similar.length})</th></tr></thead><tbody>
          <tr><td>${isRun ? "Pace" : "Tempo"}</td><td class="num">${tempoTxt(w)}</td><td class="num">${simSpeed ? (isRun ? fmtPace(1000 / simSpeed) + " /km" : nf(simSpeed * 3.6, 1) + " km/h") : "–"}</td></tr>
          <tr><td>Ø Puls</td><td class="num">${w.avgHr ?? "–"}</td><td class="num">${nf(simHr)}</td></tr>
          <tr><td>Belastung</td><td class="num">${nf(w.load)}</td><td class="num">${nf(cmp((x) => x.load))}</td></tr>
          ${isRun ? `<tr><td>Ökonomie</td><td class="num">${nf(w.ef, 2)}</td><td class="num">${nf(cmp((x) => x.ef), 2)}</td></tr>` : ""}
        </tbody></table><p class="note">Gleiche Sportart, ±30 % Dauer, ähnliche Intensität, letzte 6 Monate.</p></div>` : `<p class="muted">Zu wenige vergleichbare Einheiten.</p>`}
      </div>
    </section>
    <nav class="pager" aria-label="Weitere Einheiten">
      ${prev ? `<a href="#einheit/${prev.id}">‹ ${SPORTS[prev.sport].label}, ${fmtDate(prev.date)}</a>` : "<span></span>"}
      ${next ? `<a href="#einheit/${next.id}">${SPORTS[next.sport].label}, ${fmtDate(next.date)} ›</a>` : "<span></span>"}
    </nav>`;

  const zb = P.hr.zoneBpm(fam);
  if (w.hrSeries) {
    const ser = w.hrSeries, sp = w.speedSeries ? Object.fromEntries(w.speedSeries) : null;
    const tempo = (v) => v > .5 ? (isRun ? 1000 / v : v * 3.6) : null;
    const sets = [{ label: "Puls", data: ser.map(([t, h]) => ({ x: t / 60, y: h })), borderColor: css("--neg"), borderWidth: 1.8, pointRadius: 0, tension: .2, yAxisID: "y" }];
    if (sp) sets.push({ label: isRun ? "Pace" : "Tempo", data: w.speedSeries.map(([t, v]) => ({ x: t / 60, y: tempo(v) })).filter((p) => p.y != null && (!isRun || p.y < 900)),
      borderColor: css(SPORTS[w.sport].color), borderWidth: 1.2, pointRadius: 0, tension: .3, yAxisID: "y2" });
    if (sp && isRun && w.gapSeries) sets.push({ label: "Pace steigungsbereinigt", data: w.gapSeries.map(([t, v]) => ({ x: t / 60, y: tempo(v) })).filter((p) => p.y != null && p.y < 900),
      borderColor: css("--ink"), borderDash: [4, 3], borderWidth: 1.2, pointRadius: 0, tension: .3, yAxisID: "y2" });
    mk("cHr", {
      type: "line", data: { datasets: sets },
      options: baseOpts({
        plugins: { legend: sp ? legendBottom : { display: false }, zoneBands: { bands: [0, 1, 2, 3, 4].map((i) => [zb[i], zb[i + 1], css(`--z${i + 1}`)]) },
          tooltip: { callbacks: { title: (i) => `Minute ${nf(i[0].parsed.x, 1)}`, label: (c) => c.dataset.yAxisID === "y2" ? (isRun ? `${c.dataset.label} ${fmtPace(c.parsed.y)} /km` : `${nf(c.parsed.y, 1)} km/h`) : `Puls ${c.parsed.y} bpm` } } },
        scales: {
          x: { type: "linear", title: ax("Minuten"), grid: { display: false }, ticks: { maxTicksLimit: 8, callback: (v) => nf(v) } },
          y: { title: ax("Puls (bpm)"), suggestedMin: zb[0] - 10, suggestedMax: zb[5] },
          ...(sp ? { y2: { position: "right", reverse: isRun, grid: { display: false }, title: ax(isRun ? "Pace (min/km)" : "Tempo (km/h)"), ticks: { callback: (v) => isRun ? fmtPace(v) : nf(v) } } } : {}),
        },
      }),
    });
  }
  if (w.splits && w.splits.length >= 2) {
    const sv = w.splits.map((x) => isRun ? x.paceSec : 3600 / x.paceSec);
    const lo = Math.min(...sv), hi = Math.max(...sv), pad = (hi - lo) * .4 + (isRun ? 10 : 1);
    mk("cSplits", {
      data: { labels: w.splits.map((x) => String(x.km)), datasets: [
        { type: "line", label: isRun ? "Pace" : "Tempo", data: sv, borderColor: css(SPORTS[w.sport].color), backgroundColor: css(SPORTS[w.sport].color), borderWidth: 2.5, pointRadius: 4, tension: .2, yAxisID: "y", order: 2 },
        { type: "line", label: "Ø Puls", data: w.splits.map((x) => x.hr), borderColor: css("--neg"), borderWidth: 2, pointRadius: 3, yAxisID: "y2", order: 1 },
      ] },
      options: baseOpts({
        scales: {
          x: { title: ax("Kilometer"), grid: { display: false }, offset: true },
          y: { reverse: isRun, min: Math.max(0, lo - pad), max: hi + pad, title: ax(isRun ? "Pace (min/km)" : "Tempo (km/h)"), ticks: { callback: (v) => isRun ? fmtPace(v) : nf(v) } },
          y2: { position: "right", grid: { display: false }, title: ax("Ø Puls (bpm)") },
        },
        plugins: { legend: legendBottom, tooltip: { callbacks: { title: (i) => `Kilometer ${i[0].label}`, label: (c) => c.dataset.yAxisID === "y2" ? `Ø Puls ${c.parsed.y} bpm` : isRun ? `Pace ${fmtPace(c.parsed.y)} /km` : `${nf(c.parsed.y, 1)} km/h` } } },
      }),
    });
  }
  if (w.zones) {
    mk("cWZones", {
      type: "bar",
      data: { labels: ZONES.map((z, i) => `${z} (${zb[i]}–${zb[i + 1]})`), datasets: [{ label: "Minuten", data: w.zones.map((s) => s / 60), backgroundColor: [1, 2, 3, 4, 5].map((i) => css(`--z${i}`)) }] },
      options: baseOpts({ indexAxis: "y", plugins: { legend: { display: false }, tooltip: { callbacks: { label: (c) => `${nf(c.parsed.x, 1)} min (${nf(c.parsed.x * 60 / zt * 100)} %)` } } },
        scales: { x: { title: ax("Minuten"), beginAtZero: true }, y: { title: ax("Zone (bpm)"), grid: { display: false } } } }),
    });
  }
}

// ---------- Fortschritt ----------
function lastWeeks(n) { const w0 = weekKey(today()); return Array.from({ length: n }, (_, i) => addDays(w0, -7 * (n - 1 - i))); }
function perfCardsHtml() {
  const pf = P.perf;
  if (!pf.cs) return `<p class="muted">Noch keine ausreichenden Bestleistungen. Nötig sind Läufe mit Tempoverlauf und mindestens eine zügige Dauerbelastung von 20 Minuten.</p>`;
  const d = (a, b) => a && b ? ` <small class="${a < b ? "up" : "down"}">${a < b ? "−" : "+"}${fmtClock(Math.abs(a - b))}</small>` : "";
  const q = { hoch: "Die Bestleistungen stammen aus harten Belastungen, die Werte sind belastbar.", mittel: "Einige Bestleistungen stammen nicht aus Maximalbelastungen, die Werte sind eher zu vorsichtig.", niedrig: "Deine Läufe enthalten kaum harte Belastungen. Schwelle und Prognose sind deshalb deutlich zu vorsichtig. Ein Testlauf, z. B. 3 min und 12 min all-out mit Pause dazwischen, macht sie genau." }[pf.cs.quality];
  return `<div class="cards3">
      <div class="card"><b>${fmtPace(1000 / pf.cs.cs)}</b><span>${term("cs", "Schwellentempo /km")}</span></div>
      <div class="card"><b>${fmtClock(pf.pred.k5)}</b><span>5 km${d(pf.pred.k5, pf.predThen?.k5)}</span></div>
      <div class="card"><b>${fmtClock(pf.pred.k10)}</b><span>10 km${d(pf.pred.k10, pf.predThen?.k10)}</span></div>
    </div>
    <div class="cards3" style="margin-top:8px">
      <div class="card"><b>${fmtClock(pf.pred.hm)}</b><span>Halbmarathon${d(pf.pred.hm, pf.predThen?.hm)}</span></div>
      <div class="card"><b>${pf.cs.dprime ? nf(pf.cs.dprime) + " m" : "–"}</b><span>${term("dprime", "D′ Reserve")}</span></div>
      <div class="card"><b>${pf.cs.quality}</b><span>Aussagekraft</span></div>
    </div>
    <p class="note">Prognose bei guter Vorbereitung auf flacher Strecke, Veränderung gegenüber vor 6 Wochen. ${q}</p>
    ${pf.kmBests.length ? `<div class="panel tablewrap" style="margin-top:12px"><table><thead><tr><th>Deine schnellsten Abschnitte</th><th class="num">Zeit</th><th class="num">Pace</th><th class="num">Datum</th></tr></thead><tbody>
      ${pf.kmBests.map(({ k, b }) => `<tr><td>${k} km</td><td class="num">${fmtClock(b.t)}</td><td class="num">${fmtPace(b.t / k)} /km</td><td class="num"><a href="#einheit/${b.id}">${fmtDate(b.date)}</a></td></tr>`).join("")}
    </tbody></table><p class="note">Aus den Kilometer-Splits aller Läufe, auch mitten im Lauf.</p></div>` : ""}`;
}
function drawPah(ref) {
  charts.cPah?.destroy();
  const runs = P.ws.filter((w) => w.sport === "run" && w.pah?.[ref]).slice(-60);
  const note = document.getElementById("pahNote");
  if (runs.length < 2) { note.textContent = `Zu wenige Läufe mit Pulswerten um ${ref} bpm.`; return; }
  const y = runs.map((w) => w.pah[ref]), roll = y.map((_, i) => median(y.slice(Math.max(0, i - 4), i + 1)));
  note.textContent = `${runs.length} Läufe mit genügend Messpunkten um ${ref} bpm.`;
  mk("cPah", { data: { labels: runs.map((w) => fmtDate(w.date)), datasets: [
      { type: "line", label: "Trend (5 Läufe)", data: roll, borderColor: css("--run"), borderWidth: 2.5, pointRadius: 0, tension: .3 },
      { type: "scatter", label: "Lauf", data: y, backgroundColor: css("--run") + "88", pointRadius: 4 },
    ] },
    options: baseOpts({ onClick: (_, els) => { const e = els.find((x) => x.datasetIndex === 1); if (e) location.hash = `#einheit/${runs[e.index].id}`; },
      scales: { x: { title: ax("Lauf (Datum)"), grid: { display: false }, ticks: { maxTicksLimit: 6 } }, y: { reverse: true, title: ax(`Pace bei ${ref} bpm (min/km)`), ticks: { callback: (v) => fmtPace(v) } } },
      plugins: { legend: legendBottom, tooltip: { callbacks: { label: (c) => `${c.dataset.label}: ${fmtPace(c.parsed.y)} /km` } } } }) });
}
function viewProgress() {
  document.getElementById("view").innerHTML = `
  <section><div class="sechead"><h2>Fitness, Ermüdung, Form</h2></div>
    <p class="lead">Fitness = 42-Tage-Schnitt der Belastung, Ermüdung = 7-Tage-Schnitt, Form = Fitness − Ermüdung.</p>
    <div class="chartbox tall"><canvas id="cForm"></canvas></div></section>
  <section><div class="sechead"><h2>Umfang je Woche</h2>
    <div class="seg" id="segVol" role="group" aria-label="Kennzahl"><button data-m="hours" aria-pressed="true">Stunden</button><button data-m="km" aria-pressed="false">km</button><button data-m="load" aria-pressed="false">Belastung</button></div></div>
    <div class="chartbox"><canvas id="cVol"></canvas></div></section>
  <section><div class="sechead"><h2>Pace bei festem Puls</h2>
    <div class="seg" id="segRef" role="group" aria-label="Referenzpuls">${P.perf.refs.map((r, i) => `<button data-r="${r}" aria-pressed="${i === 1}">${r} bpm</button>`).join("")}</div></div>
    <p class="lead">Wie schnell du bei gleichem Puls läufst, steigungsbereinigt und ohne die ersten 10 Minuten. Wird die Linie schneller, wächst deine aerobe Leistungsfähigkeit.</p>
    <div class="chartbox"><canvas id="cPah"></canvas></div><p class="note" id="pahNote"></p></section>
  <section><div class="sechead"><h2>Schwelle und Prognose</h2></div>
    ${perfCardsHtml()}
  </section>
  <div class="grid2">
    <section><div class="sechead"><h2>Bestleistungskurve</h2></div><p class="lead">Schnellste Durchschnitts-Pace je Dauer aus deinen Läufen.</p><div class="chartbox"><canvas id="cMM"></canvas></div></section>
    <section><div class="sechead"><h2>Prognose 10 km im Verlauf</h2></div><p class="lead">Jede Woche aus den Bestleistungen der 90 Tage davor berechnet.</p><div class="chartbox"><canvas id="cPred"></canvas></div></section>
  </div>
  <div class="grid2">
    <section><div class="sechead"><h2>${term("ef", "Laufökonomie")}</h2></div><p class="lead">Meter pro Minute je Herzschlag. Steigt der Wert, läufst du bei gleichem Puls schneller.</p><div class="chartbox"><canvas id="cEF"></canvas></div></section>
    <section><div class="sechead"><h2>VO₂max</h2></div><p class="lead">Schätzung der Uhr aus Läufen.</p><div class="chartbox"><canvas id="cVo2"></canvas></div></section>
  </div>
  <div class="grid2">
    <section><div class="sechead"><h2>Intensitätsverteilung</h2></div><p class="lead" id="zoneSummary"></p><div class="chartbox"><canvas id="cZones"></canvas></div></section>
    <section><div class="sechead"><h2>Fitness und Ruhepuls</h2></div><p class="lead">Steigt die Fitness bei sinkendem Ruhepuls, schlägt das Training an. Gleiche Wochen, oben Fitness, unten Ruhepuls.</p><div class="chartbox short"><canvas id="cFitRhr"></canvas></div><div class="chartbox short" style="margin-top:8px"><canvas id="cFitRhr2"></canvas></div></section>
  </div>`;
  const s = P.series.slice(-120);
  mk("cForm", {
    data: { labels: s.map((d) => fmtDate(d.date)), datasets: [
      { type: "bar", label: "Form", data: s.map((d) => d.tsb), backgroundColor: s.map((d) => d.tsb >= 0 ? css("--pos") : css("--neg")), order: 3 },
      { type: "line", label: "Fitness", data: s.map((d) => d.ctl), borderColor: css("--fit"), borderWidth: 2.5, pointRadius: 0, tension: .3, order: 1 },
      { type: "line", label: "Ermüdung", data: s.map((d) => d.atl), borderColor: css("--fatigue"), borderWidth: 1.5, pointRadius: 0, tension: .3, order: 2 },
    ] },
    options: baseOpts({ scales: { x: { title: ax("Datum"), grid: { display: false }, ticks: { maxTicksLimit: 7 } }, y: { title: ax("Belastungspunkte (TRIMP)") } },
      plugins: { legend: legendBottom, tooltip: { callbacks: { label: (c) => `${c.dataset.label}: ${nf(c.parsed.y)}` } } } }),
  });
  drawVolume("hours");
  document.querySelectorAll("#segVol button").forEach((b) => b.onclick = () => { document.querySelectorAll("#segVol button").forEach((x) => x.setAttribute("aria-pressed", x === b)); drawVolume(b.dataset.m); });

  const runs = P.ws.filter((w) => w.ef).slice(-60), ef = runs.map((w) => w.ef);
  const roll = ef.map((_, i) => mean(ef.slice(Math.max(0, i - 4), i + 1)));
  mk("cEF", {
    data: { labels: runs.map((w) => fmtDate(w.date)), datasets: [
      { type: "line", label: "Trend (5 Läufe)", data: roll, borderColor: css("--run"), borderWidth: 2.5, pointRadius: 0, tension: .3 },
      { type: "scatter", label: "Lauf", data: ef, backgroundColor: css("--run") + "88", pointRadius: 3.5 },
    ] },
    options: baseOpts({ scales: { x: { title: ax("Lauf (Datum)"), grid: { display: false }, ticks: { maxTicksLimit: 6 } }, y: { title: ax("Ökonomie (m/min je bpm)"), ticks: { callback: (v) => nf(v, 2) } } },
      plugins: { legend: legendBottom, tooltip: { callbacks: { afterLabel: (c) => `Pace ${fmtPace(paceOf(runs[c.dataIndex]))} /km`, label: (c) => `${c.dataset.label}: ${nf(c.parsed.y, 2)}` } } } }),
  });
  drawPah(P.perf.refs[1]);
  document.querySelectorAll("#segRef button").forEach((b) => b.onclick = () => { document.querySelectorAll("#segRef button").forEach((x) => x.setAttribute("aria-pressed", x === b)); drawPah(Number(b.dataset.r)); });
  const pf = P.perf, mmD = PERF_D.filter((d) => pf.bestsAll[d]);
  if (mmD.length) mk("cMM", { type: "line", data: { labels: mmD.map(durLabel), datasets: [
      { label: "Letzte 90 Tage", data: mmD.map((d) => pf.bests90[d] ? 1000 / pf.bests90[d].v : null), borderColor: css("--run"), borderWidth: 2.5, pointRadius: 3, tension: .25 },
      { label: "Letzte 6 Wochen", data: mmD.map((d) => pf.bests42[d] ? 1000 / pf.bests42[d].v : null), borderColor: css("--fatigue"), borderWidth: 1.8, pointRadius: 2, tension: .25, borderDash: [5, 4] },
      ...(pf.cs ? [{ label: "Critical Speed", data: mmD.map(() => 1000 / pf.cs.cs), borderColor: css("--muted"), borderWidth: 1, pointRadius: 0, borderDash: [2, 3] }] : []),
    ] },
    options: baseOpts({ scales: { x: { title: ax("Dauer der Belastung"), grid: { display: false } }, y: { reverse: true, title: ax("Pace (min/km)"), ticks: { callback: (v) => fmtPace(v) } } },
      plugins: { legend: legendBottom, tooltip: { callbacks: { label: (c) => `${c.dataset.label}: ${fmtPace(c.parsed.y)} /km` } } } }) });
  else document.getElementById("cMM").parentElement.innerHTML = `<p class="muted">Noch keine Läufe mit Tempoverlauf.</p>`;
  const tr = pf.trend.filter((x) => x.k10);
  if (tr.length >= 2) mk("cPred", { type: "line", data: { labels: pf.trend.map((x) => fmtDate(x.wk)), datasets: [{ label: "10 km", data: pf.trend.map((x) => x.k10 ? x.k10 / 60 : null), borderColor: css("--run"), borderWidth: 2.5, pointRadius: 2, spanGaps: true, tension: .3 }] },
    options: baseOpts({ plugins: { legend: { display: false }, tooltip: { callbacks: { label: (c) => `Prognose 10 km: ${fmtClock(c.parsed.y * 60)}` } } },
      scales: { x: { title: ax("Woche ab"), grid: { display: false }, ticks: { maxTicksLimit: 6 } }, y: { reverse: true, title: ax("Prognose 10 km (min:s)"), ticks: { callback: (v) => fmtClock(v * 60) } } } }) });
  else document.getElementById("cPred").parentElement.innerHTML = `<p class="muted">Für einen Verlauf braucht es Bestleistungen aus mehreren Wochen.</p>`;
  const vo = P.ws.filter((w) => w.vo2max).slice(-80);
  mk("cVo2", { type: "line", data: { labels: vo.map((w) => fmtDate(w.date)), datasets: [{ label: "VO₂max", data: vo.map((w) => w.vo2max), borderColor: css("--ride"), borderWidth: 2.5, pointRadius: 2, tension: .3 }] },
    options: baseOpts({ plugins: { legend: { display: false } }, scales: { x: { title: ax("Lauf (Datum)"), grid: { display: false }, ticks: { maxTicksLimit: 6 } }, y: { title: ax("VO₂max (ml/kg/min)") } } }) });

  const weeks = lastWeeks(12), per = {};
  for (const w of P.ws) if (w.zones) { const a = per[weekKey(w.date)] ||= [0, 0, 0, 0, 0]; w.zones.forEach((x, i) => a[i] += x); }
  const rc = I.rec;
  document.getElementById("zoneSummary").textContent = rc.easyShare != null ? `Letzte 8 Wochen: ${nf(rc.easyShare)} % locker (Z1–Z2), ${nf(rc.hardShare)} % hart (Z4–Z5). Richtwert rund 80 % locker.` : "Noch keine Pulsverläufe importiert.";
  mk("cZones", { type: "bar", data: { labels: weeks.map((w) => fmtDate(w)), datasets: ZONES.map((z, i) => ({ label: z, backgroundColor: css(`--z${i + 1}`), stack: "z",
      data: weeks.map((w) => { const a = per[w], t = a ? a.reduce((x, y) => x + y, 0) : 0; return t ? a[i] / t * 100 : 0; }) })) },
    options: baseOpts({ scales: { x: { stacked: true, title: ax("Woche ab"), grid: { display: false }, ticks: { maxRotation: 0, autoSkip: true, maxTicksLimit: 6 } }, y: { stacked: true, max: 100, title: ax("Anteil der Trainingszeit"), ticks: { callback: (v) => v + " %" } } },
      plugins: { legend: legendBottom, tooltip: { callbacks: { label: (c) => `${c.dataset.label}: ${nf(c.parsed.y)} %` } } } }) });

  const w26 = lastWeeks(26);
  const xw = { title: ax("Woche ab"), grid: { display: false }, ticks: { maxTicksLimit: 7 } };
  mk("cFitRhr", { type: "line", data: { labels: w26.map((w) => fmtDate(w)), datasets: [
      { label: "Fitness", data: w26.map((w) => P.byDate[[addDays(w, 6), today()].sort()[0]]?.ctl ?? null), borderColor: css("--fit"), borderWidth: 2.5, pointRadius: 0, tension: .3 }] },
    options: baseOpts({ plugins: { legend: { display: false } }, scales: { x: { ...xw, title: { display: false } }, y: { title: ax("Fitness (TRIMP)") } } }) });
  mk("cFitRhr2", { type: "line", data: { labels: w26.map((w) => fmtDate(w)), datasets: [
      { label: "Ruhepuls (Wochenmedian)", data: w26.map((w) => median([...Array(7)].map((_, i) => P.days[addDays(w, i)]?.rhr))), borderColor: css("--ink"), borderWidth: 2, pointRadius: 2, spanGaps: true, tension: .3 }] },
    options: baseOpts({ plugins: { legend: { display: false } }, scales: { x: xw, y: { title: ax("Ruhepuls (bpm)") } } }) });
}
function drawVolume(metric) {
  charts.cVol?.destroy();
  const weeks = lastWeeks(16), agg = {};
  for (const w of P.ws) { const a = (agg[weekKey(w.date)] ||= {}); const s = a[w.sport] ||= { sec: 0, m: 0, load: 0 }; s.sec += w.durationSec; s.m += w.distanceM || 0; s.load += w.load; }
  const val = (s) => !s ? 0 : metric === "hours" ? s.sec / 3600 : metric === "km" ? s.m / 1000 : s.load;
  const [unit, title] = { hours: ["h", "Stunden"], km: ["km", "Kilometer"], load: ["", "Belastungspunkte (TRIMP)"] }[metric];
  mk("cVol", { type: "bar", data: { labels: weeks.map((w) => fmtDate(w)), datasets: Object.keys(SPORTS).filter((k) => P.ws.some((w) => w.sport === k)).map((k) => ({ label: SPORTS[k].label, data: weeks.map((w) => val(agg[w]?.[k])), backgroundColor: css(SPORTS[k].color), stack: "s" })) },
    options: baseOpts({ scales: { x: { stacked: true, title: ax("Woche ab"), grid: { display: false }, ticks: { maxRotation: 0, autoSkip: true, maxTicksLimit: 6 } }, y: { stacked: true, title: ax(title) } },
      plugins: { legend: legendBottom, tooltip: { callbacks: { title: (i) => `Woche ab ${i[0].label}`, label: (c) => `${c.dataset.label}: ${nf(c.parsed.y, metric === "load" ? 0 : 1)} ${unit}` } } } }) });
}

// ---------- Analyse ----------
function viewAnalysis() {
  document.getElementById("view").innerHTML = `
  ${moreLink("training", "Was dein Training beeinflusst, steht")}
  <section><div class="sechead"><h2>Belastung und Ruhepuls</h2></div><p class="lead">Letzte 60 Tage, gleiche Zeitachse. Oben die Belastung je Tag, unten der Ruhepuls mit deinem 30-Tage-Basiswert (gestrichelt).</p><div class="chartbox short"><canvas id="cDaily"></canvas></div><div class="chartbox short" style="margin-top:8px"><canvas id="cDaily2"></canvas></div></section>
  <div class="grid2">
    <section><div class="sechead"><h2>Ruhepuls nach harten Tagen</h2></div><p class="lead">Abweichung vom Basiswert in den Nächten nach den härtesten 20 % deiner Trainingstage, verglichen mit Ruhetagen.</p><div class="chartbox"><canvas id="cRecovery"></canvas></div></section>
    <section><div class="sechead"><h2>Was deine Laufökonomie beeinflusst</h2></div><p class="lead">Ökonomie relativ zu deinem Trend, je nach Zustand am Lauftag. In Klammern: Anzahl Läufe.</p><div class="chartbox" id="condBox"><canvas id="cCond"></canvas></div></section>
  </div>`;
  const s = P.series.slice(-60), labels = s.map((d) => fmtDate(d.date));
  const xd = { title: ax("Datum"), grid: { display: false }, ticks: { maxTicksLimit: 8 } };
  mk("cDaily", { type: "bar", data: { labels, datasets: [{ label: "Belastung", data: s.map((d) => d.load || null), backgroundColor: css("--fatigue") }] },
    options: baseOpts({ plugins: { legend: { display: false } }, scales: { x: { ...xd, title: { display: false } }, y: { title: ax("Belastung (TRIMP)"), beginAtZero: true } } }) });
  mk("cDaily2", { type: "line", data: { labels, datasets: [
      { label: "Ruhepuls", data: s.map((d) => P.days[d.date]?.rhr ?? null), borderColor: css("--ink"), borderWidth: 2, pointRadius: 2, spanGaps: true, tension: .25 },
      { label: "Basiswert", data: s.map((d) => baseline(P.days, d.date, "rhr")?.m ?? null), borderColor: css("--muted"), borderDash: [5, 4], borderWidth: 1, pointRadius: 0, spanGaps: true },
    ] }, options: baseOpts({ scales: { x: xd, y: { title: ax("Ruhepuls (bpm)") } } }) });
  const rc = I.rec, ctrl = mean(rc.ctrl);
  mk("cRecovery", { data: { labels: ["1. Nacht", "2. Nacht", "3. Nacht"].map((l, i) => `${l} (${rc.hard[i].length})`), datasets: [
      { type: "bar", label: "Nach hartem Tag", data: rc.hard.map((a) => mean(a)), backgroundColor: css("--neg") },
      { type: "line", label: `Nach Ruhetag (${rc.ctrl.length})`, data: [ctrl, ctrl, ctrl], borderColor: css("--ink"), borderDash: [5, 4], borderWidth: 1.5, pointRadius: 0 },
    ] },
    options: baseOpts({ scales: { x: { title: ax("Nacht nach dem harten Tag (Anzahl)"), grid: { display: false } }, y: { title: ax("Abweichung vom Basiswert (bpm)") } },
      plugins: { legend: legendBottom, tooltip: { callbacks: { label: (c) => `${c.dataset.label}: ${sg(c.parsed.y, 1)} bpm` } } } }) });
  const c = I.cond;
  if (!c.length) document.getElementById("condBox").innerHTML = `<p class="muted">Noch zu wenig Läufe mit Schlaf- und Ruhepulsdaten.</p>`;
  else mk("cCond", { type: "bar", data: { labels: c.map(([l, , n]) => `${l} (${n})`), datasets: [{ label: "Ökonomie vs. Trend", data: c.map(([, x]) => x), backgroundColor: c.map(([, x]) => x >= 0 ? css("--pos") : css("--neg")) }] },
    options: baseOpts({ indexAxis: "y", plugins: { legend: { display: false }, tooltip: { callbacks: { label: (x) => `${sg(x.parsed.x, 1)} %` } } },
      scales: { x: { title: ax("Laufökonomie gegenüber Trend (%)"), ticks: { callback: (v) => sg(v) + " %" } }, y: { title: ax("Zustand am Lauftag"), grid: { display: false } } } }) });
}


// ================= Beispieldaten =================
function demoData() {
  const ws = [], days = {}; const now = Date.now() / 1000; let id = 1, carry = 0;
  const rnd = (a, b) => a + Math.random() * (b - a);
  for (let d = 220; d >= 0; d--) {
    const t = now - d * 86400, date = dayKey(new Date(t * 1000)), wd = new Date(t * 1000).getDay(), prog = (220 - d) / 220;
    const sleep = Math.round(rnd(330, 500)), rhr = Math.round(56 - prog * 4 + carry * 4 + rnd(-1.5, 1.5));
    days[date] = { rhr, sleepMin: sleep, deepMin: Math.round(sleep * rnd(.15, .25)), remMin: Math.round(sleep * .2), awakeMin: 15, sleepScore: 75, steps: 8000 };
    const plan = { 2: ["1", 45], 4: ["10", 60], 6: ["9", 120], 0: ["1", 80], 3: ["1", 40] }[wd];
    carry = Math.max(0, carry - .6);
    if (!plan || Math.random() < .15) continue;
    const [type, min] = plan, dur = min * 60 * rnd(.8, 1.25), isRun = type === "1";
    const hard = Math.random() < .3, avg = Math.round(hard ? rnd(150, 165) : rnd(112, 126));
    if (hard || min >= 80) carry += 1;
    const penalty = (sleep < 380 ? .05 : 0) + (rhr > 56 - prog * 4 + 2 ? .03 : 0);
    const speed = isRun ? (150 + prog * 20) * (avg / 140) * (1 - penalty) * rnd(.97, 1.03) : 430 + prog * 40;
    const bins = {}, series = [];
    for (let s = 0; s < dur; s += 15) {
      const warm = Math.min(1, s / 600), interval = hard && s > 900 && s < dur - 600 ? (Math.floor(s / 240) % 2 ? 12 : -6) : 0;
      const hr = Math.round(95 + (avg - 95) * warm + interval + rnd(-4, 4));
      series.push([s, hr]); const b = Math.floor(hr / 5) * 5; bins[b] = (bins[b] || 0) + 15;
    }
    ws.push({ id: String(id++), type, start: t - 3600, durationSec: dur, distanceM: type === "10" ? null : speed * dur / 60, avgHr: avg,
      maxHr: Math.min(isRun ? 186 : 178, Math.max(...series.map((x) => x[1]))), ascentM: type === "10" ? null : Math.round(rnd(20, 400)), cadence: isRun ? Math.round(rnd(162, 176)) : null,
      paceSecKm: isRun ? 60000 / speed : null, vo2max: isRun ? Math.round(46 + prog * 3 + rnd(-1, 1)) : null, te: rnd(2, 4.2), kcal: Math.round(dur / 60 * 11), hrBins: bins, hrSeries: series,
      speedSeries: type === "10" ? null : series.map(([t, h]) => [t, Math.max(.8, speed / 60 * (1 + (h - avg) / 250) * rnd(.95, 1.05))]),
      gapSeries: type !== "1" ? null : series.map(([t, h]) => [t, Math.max(.8, speed / 60 * (1 + (h - avg) / 250) * rnd(.98, 1.02))]),
      splits: type === "10" ? null : Array.from({ length: Math.floor(speed * dur / 60 / 1000) }, (_, k) => ({ km: k + 1, paceSec: Math.round(60000 / speed * rnd(.95, 1.06)), hr: Math.round(avg + rnd(-6, 8)), cadence: isRun ? Math.round(rnd(160, 175)) : null, cumSec: Math.round((k + 1) * 60000 / speed) })) });
  }
  return { demo: true, meta: null, days, workouts: ws };
}


// ---------- Navigation im Bereich Training ----------
const TRAIN_SUB = { uebersicht: ["Übersicht", viewTrainOverview], einheiten: ["Einheiten", viewList], fortschritt: ["Fortschritt", viewProgress], analyse: ["Analyse", viewAnalysis] };
function renderTrain(sub) {
  if (!TRAIN_SUB[sub]) sub = "uebersicht";
  destroyCharts();
  TRAIN_SUB[sub][1]();
  document.getElementById("view").insertAdjacentHTML("afterbegin", `<nav class="subnav" aria-label="Training">${Object.entries(TRAIN_SUB).map(([k, [l]]) => `<a href="#training/${k}" aria-current="${k === sub ? "page" : "false"}">${l}</a>`).join("")}</nav>`);
}
