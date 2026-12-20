// Gesundheit: Schlaf, Körperwerte, Tagespuls, Erholung und Zusammenhänge
let HEALTH = { days: {}, hrday: {}, vitals: {} };

// ---------- Zeit-Helfer ----------
// Uhrzeit als Stunden ab 0 Uhr; Einschlafzeiten nach Mitternacht werden auf 24+ gesetzt
const clockH = (sec) => { const d = new Date(sec * 1000); return d.getHours() + d.getMinutes() / 60; };
const bedH = (sec) => { const h = clockH(sec); return h < 15 ? h + 24 : h; };
const fmtClock2 = (h) => { if (h == null || !isFinite(h)) return "–"; const m = Math.round(((h % 24) + 24) % 24 * 60); return `${String(Math.floor(m / 60) % 24).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`; };
const isFree = (date) => [0, 6].includes(new Date(date + "T12:00:00").getDay()); // Nacht vor Sa/So
const WD = ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"];
const wdIdx = (date) => (new Date(date + "T12:00:00").getDay() + 6) % 7;
const lastN = (n, end = today()) => Array.from({ length: n }, (_, i) => addDays(end, i - n + 1));
const vbase = (key, date, win = 30) => { // Basiswert aus Vitalwerten
  const vals = []; for (let i = 1; i <= win; i++) { const v = HEALTH.vitals[addDays(date, -i)]?.[key]; if (v != null) vals.push(v); }
  if (vals.length < 7) return null;
  const m = median(vals); return { m, spread: Math.max(key === "hrv" ? 3 : key === "tempDelta" ? .15 : 1, 1.4826 * median(vals.map((v) => Math.abs(v - m)))), n: vals.length };
};

// ---------- Analytik ----------
function healthAnalysis() {
  const days = HEALTH.days, vit = HEALTH.vitals, hrd = HEALTH.hrday, t = today();
  const dates = Object.keys(days).sort();
  const nights = dates.filter((d) => days[d].sleepMin);
  const recent = (n) => nights.filter((d) => d > addDays(t, -n));

  // Schlafbedarf: Median der Nächte vor freien Tagen (ohne Wecker), sonst 75-%-Quantil, 7–9 h begrenzt
  const free = recent(90).filter(isFree).map((d) => days[d].sleepMin);
  const needRaw = free.length >= 6 ? median(free) : quantile(recent(60).map((d) => days[d].sleepMin), .75);
  const need = Math.round(Math.min(540, Math.max(420, needRaw ?? 450)));
  const needSource = free.length >= 6 ? `Median deiner ${free.length} Nächte vor Wochenendtagen (90 Tage)` : "75-%-Quantil deiner Schlafdauer (60 Tage)";

  // Schlafdefizit der letzten 7 Nächte (nur Defizit, Überschuss gleicht bis zur Hälfte aus)
  const week = lastN(7).map((d) => days[d]?.sleepMin).filter((v) => v != null);
  const debt = week.length ? Math.round(week.reduce((s, v) => s + (v < need ? need - v : -(v - need) / 2), 0)) : null;

  // Rhythmus: Einschlaf- und Aufwachzeiten
  const withTimes = (n) => recent(n).filter((d) => days[d].bed && days[d].wake);
  const beds = (arr) => arr.map((d) => bedH(days[d].bed)), wakes = (arr) => arr.map((d) => clockH(days[d].wake));
  const t30 = withTimes(30);
  const work30 = t30.filter((d) => !isFree(d)), free30 = t30.filter(isFree);
  const bedSd = t30.length >= 7 ? sd(beds(t30)) * 60 : null;
  const mid = (arr) => mean(arr.map((d) => (bedH(days[d].bed) + clockH(days[d].wake) + 24) / 2));
  const jetlag = work30.length >= 4 && free30.length >= 2 ? (mid(free30) - mid(work30)) * 60 : null;
  const wakeWork = work30.length >= 4 ? median(wakes(work30)) : null;
  const bedtime = wakeWork != null ? wakeWork + 24 - need / 60 - .25 - (debt > 60 ? .5 : 0) : null;

  const out = [];
  const add = (o) => out.push(o);

  // 1) Regelmäßigkeit -> Schlafscore und Ruhepuls am Morgen
  const t120 = withTimes(120);
  if (t120.length >= 20) {
    const reg = [], irr = [], regR = [], irrR = [];
    for (const d of t120) {
      const prev = t120.filter((x) => x < d && x >= addDays(d, -14)); if (prev.length < 5) continue;
      const dev = Math.abs(bedH(days[d].bed) - median(beds(prev))) * 60, b = baseline(days, d, "rhr");
      const sc = days[d].sleepScore, dr = days[d].rhr && b ? days[d].rhr - b.m : null;
      if (dev <= 30) { reg.push(sc); regR.push(dr); } else if (dev >= 60) { irr.push(sc); irrR.push(dr); }
    }
    const w = welch(reg, irr, 4), wr = welch(irrR, regR, 4);
    if (w) add({ area: "schlaf", cls: Math.abs(w.t) >= 2 ? "solid" : "", title: "Regelmäßige Schlafenszeit",
      text: `Gehst du höchstens 30 Minuten abweichend von deiner üblichen Zeit ins Bett, liegt dein Schlafscore im Schnitt ${nf(Math.abs(w.diff))} Punkte ${w.diff >= 0 ? "höher" : "niedriger"} als bei mehr als einer Stunde Abweichung.${wr && wr.diff > .5 ? ` Der Ruhepuls am Morgen ist nach unregelmäßigen Nächten ${nf(wr.diff, 1)} bpm höher.` : ""}`,
      meta: `${strength(w)}, ${w.na} regelmäßige gegen ${w.nb} unregelmäßige Nächte` });
  }
  // 2) Arbeitstag gegen Wochenende
  if (jetlag != null) {
    const dW = median(work30.map((d) => days[d].sleepMin)), dF = median(free30.map((d) => days[d].sleepMin));
    add({ area: "schlaf", cls: Math.abs(jetlag) >= 60 ? "warn" : "", title: "Arbeitstag und Wochenende",
      text: `Am Wochenende liegt die Mitte deines Schlafs ${nf(Math.abs(jetlag))} min ${jetlag >= 0 ? "später" : "früher"} als unter der Woche, du schläfst ${fmtH(dF)} statt ${fmtH(dW)}. ${Math.abs(jetlag) >= 60 ? "Über einer Stunde Verschiebung wirkt wie ein kleiner Jetlag am Montag." : "Der Rhythmus bleibt über die Woche stabil."}`,
      meta: `${work30.length} Arbeitstag- und ${free30.length} Wochenendnächte der letzten 30 Tage` });
  }
  // 3) Schlafdefizit -> Ruhepuls
  if (nights.length >= 40) {
    const hi = [], lo = [];
    for (const d of nights.slice(-180)) {
      const prev = [0, 1, 2].map((i) => days[addDays(d, -i)]?.sleepMin); if (prev.some((v) => v == null)) continue;
      const def = prev.reduce((s, v) => s + Math.max(0, need - v), 0), b = baseline(days, d, "rhr");
      if (!days[d].rhr || !b) continue;
      (def >= 90 ? hi : def <= 20 ? lo : []).push(days[d].rhr - b.m);
    }
    const w = welch(hi, lo, 5);
    if (w) add({ area: "schlaf", cls: w.t >= 2 ? "solid" : "", title: "Schlafdefizit und Erholung",
      text: `Fehlen dir in drei Nächten zusammen mindestens 90 Minuten zum Bedarf, liegt dein Ruhepuls ${nf(Math.abs(w.diff), 1)} bpm ${w.diff >= 0 ? "höher" : "niedriger"} als nach ausreichend Schlaf.`,
      meta: `${strength(w)}, ${w.na} gegen ${w.nb} Tage, Bedarf ${fmtH(need)}` });
  }
  // 4) Trainingszeitpunkt -> Schlaf der Nacht
  if (P?.ws?.length) {
    const late = [], early = [], lateD = [], earlyD = [];
    for (const w of P.ws) {
      const h = new Date(w.start * 1000).getHours(), n = days[addDays(w.date, 1)];
      if (!n?.sleepScore || !(w.isHard || w.load >= (P.hardThr || 999) * .7)) continue;
      const deepShare = n.deepMin != null && n.sleepMin ? n.deepMin / n.sleepMin * 100 : null;
      if (h >= 19) { late.push(n.sleepScore); lateD.push(deepShare); } else if (h < 17) { early.push(n.sleepScore); earlyD.push(deepShare); }
    }
    const w = welch(early, late, 3), wd = welch(earlyD, lateD, 3);
    if (w) add({ area: "schlaf", cls: Math.abs(w.t) >= 2 ? "solid" : "", title: "Später Sport und Schlaf",
      text: `Nach harten Einheiten ab 19 Uhr liegt dein Schlafscore ${nf(Math.abs(w.diff))} Punkte ${w.diff >= 0 ? "niedriger" : "höher"} als nach harten Einheiten vor 17 Uhr${wd ? `, der Tiefschlafanteil ${nf(Math.abs(wd.diff), 1)} Prozentpunkte ${wd.diff >= 0 ? "niedriger" : "höher"}` : ""}.`,
      meta: `${strength(w)}, ${w.nb} späte gegen ${w.na} frühe harte Einheiten` });
  }
  // 5) Bewegung im Alltag -> Schlaf
  const stepDays = dates.filter((d) => days[d].steps > 500 && days[addDays(d, 1)]?.sleepScore).slice(-180);
  if (stepDays.length >= 30) {
    const q1 = quantile(stepDays.map((d) => days[d].steps), .25), q3 = quantile(stepDays.map((d) => days[d].steps), .75);
    const hi = stepDays.filter((d) => days[d].steps >= q3).map((d) => days[addDays(d, 1)].sleepScore);
    const lo = stepDays.filter((d) => days[d].steps <= q1).map((d) => days[addDays(d, 1)].sleepScore);
    const w = q3 > q1 * 1.3 ? welch(hi, lo, 6) : null;
    if (w) add({ area: "schlaf", cls: Math.abs(w.t) >= 2 ? "solid" : "", title: "Aktive Tage und Schlaf",
      text: `Nach Tagen mit mehr als ${nf(q3)} Schritten liegt dein Schlafscore ${nf(Math.abs(w.diff))} Punkte ${w.diff >= 0 ? "höher" : "niedriger"} als nach Tagen unter ${nf(q1)} Schritten.`,
      meta: `${strength(w)}, ${w.na} aktive gegen ${w.nb} ruhige Tage` });
  }
  // 6) Stress am Abend -> Nacht
  const stressDays = Object.keys(vit).filter((d) => vit[d].stressEve != null && days[addDays(d, 1)]?.sleepMin).slice(-180);
  if (stressDays.length >= 20) {
    const m = median(stressDays.map((d) => vit[d].stressEve));
    const hi = stressDays.filter((d) => vit[d].stressEve > m + 5), lo = stressDays.filter((d) => vit[d].stressEve < m - 5);
    const f = (arr, k) => arr.map((d) => days[addDays(d, 1)][k]);
    const w = welch(f(lo, "deepMin"), f(hi, "deepMin"), 5), ws = welch(f(lo, "sleepScore"), f(hi, "sleepScore"), 5);
    if (w) add({ area: "koerper", cls: Math.abs(w.t) >= 2 ? "solid" : "", title: "Stress am Abend",
      text: `An Abenden mit erhöhtem Stress (über ${nf(m + 5)}) hast du in der Nacht ${nf(Math.abs(w.diff))} min ${w.diff >= 0 ? "weniger" : "mehr"} Tiefschlaf${ws ? ` und ${nf(Math.abs(ws.diff))} Punkte ${ws.diff >= 0 ? "weniger" : "mehr"} Schlafscore` : ""} als an ruhigen Abenden.`,
      meta: `${strength(w)}, ${w.nb} stressige gegen ${w.na} ruhige Abende` });
  }
  // 7) HRV-Trend
  const hrvDates = Object.keys(vit).filter((d) => vit[d].hrv).sort();
  if (hrvDates.length >= 21) {
    const a7 = mean(hrvDates.filter((d) => d > addDays(t, -7)).map((d) => vit[d].hrv));
    const a42 = mean(hrvDates.filter((d) => d > addDays(t, -42) && d <= addDays(t, -7)).map((d) => vit[d].hrv));
    if (a7 && a42) { const p = (a7 / a42 - 1) * 100;
      add({ area: "koerper", cls: p <= -10 ? "warn" : p >= 5 ? "solid" : "", title: "Herzfrequenzvariabilität",
        text: `Deine nächtliche HRV liegt in den letzten 7 Tagen bei ${nf(a7)} ms, ${sg(p)} % gegenüber den 5 Wochen davor. ${p <= -10 ? "Ein deutlicher Rückgang zeigt anhaltende Belastung: Stress, Schlafmangel, Training oder ein Infekt." : p >= 5 ? "Steigende HRV spricht für gute Erholung." : "Stabil."}`,
        meta: `${hrvDates.filter((d) => d > addDays(t, -7)).length} Nächte gegen ${hrvDates.filter((d) => d > addDays(t, -42) && d <= addDays(t, -7)).length} Nächte` }); }
  }

  // Infekt-Frühwarnung: mindestens zwei Signale gleichzeitig
  const ref = [t, addDays(t, -1)].find((d) => days[d]?.rhr || vit[d]) || t;
  const signals = [];
  const br = baseline(days, ref, "rhr");
  if (days[ref]?.rhr && br && days[ref].rhr - br.m >= Math.max(3, 1.5 * br.spread)) signals.push(`Ruhepuls ${sg(days[ref].rhr - br.m)} bpm`);
  const td = vit[ref]?.tempDelta; if (td != null && td >= .3) signals.push(`Hauttemperatur +${nf(td, 1)} °C`);
  const bh = vbase("hrv", ref); if (vit[ref]?.hrv && bh && vit[ref].hrv <= bh.m - 1.5 * bh.spread) signals.push(`HRV ${sg(vit[ref].hrv - bh.m)} ms`);
  const sl = days[ref]?.sleepMin, bs = baseline(days, ref, "sleepMin"); if (sl && bs && sl - bs.m <= -60) signals.push("kurze Nacht");
  const infection = signals.filter((s) => !s.includes("Nacht")).length >= 2 ? signals : null;

  return { need, needSource, debt, bedSd, jetlag, wakeWork, bedtime, insights: out, infection, ref };
}

// Erholungsstatus: ergänzt die Trainingsbereitschaft um HRV und Hauttemperatur
function recoveryStatus() {
  const days = HEALTH.days, vit = HEALTH.vitals, t = today();
  const ref = [t, addDays(t, -1)].find((d) => days[d]?.rhr || days[d]?.sleepMin || vit[d]?.hrv) || null;
  const reasons = []; let score = 0, n = 0;
  if (ref) {
    const d = days[ref] || {}, v = vit[ref] || {};
    const br = baseline(days, ref, "rhr");
    if (d.rhr && br) { n++; const z = (d.rhr - br.m) / br.spread;
      if (z >= 1.5) { score -= 2; reasons.push(["neg", `Ruhepuls ${nf(d.rhr - br.m)} bpm über Basiswert`]); }
      else if (z >= .75) { score -= 1; reasons.push(["neg", `Ruhepuls leicht erhöht (${sg(d.rhr - br.m)} bpm)`]); }
      else if (z <= -.5) { score += .5; reasons.push(["pos", "Ruhepuls unter Basiswert"]); }
      else reasons.push(["", "Ruhepuls normal"]); }
    const bh = vbase("hrv", ref);
    if (v.hrv && bh) { n++; const z = (v.hrv - bh.m) / bh.spread;
      if (z <= -1.5) { score -= 2; reasons.push(["neg", `HRV ${nf(bh.m - v.hrv)} ms unter Basiswert`]); }
      else if (z <= -.75) { score -= 1; reasons.push(["neg", "HRV leicht gesenkt"]); }
      else if (z >= .75) { score += .5; reasons.push(["pos", "HRV über Basiswert"]); }
      else reasons.push(["", "HRV normal"]); }
    if (d.sleepMin) { n++; const need = H?.need ?? 450, diff = d.sleepMin - need;
      if (diff <= -90) { score -= 1.5; reasons.push(["neg", `Nur ${fmtH(d.sleepMin)} geschlafen, ${nf(-diff)} min unter Bedarf`]); }
      else if (diff <= -40) { score -= .5; reasons.push(["neg", `Etwas zu kurz geschlafen (${fmtH(d.sleepMin)})`]); }
      else { score += .25; reasons.push(["pos", `Ausreichend geschlafen (${fmtH(d.sleepMin)})`]); } }
    if (v.tempDelta != null && v.tempDelta >= .3) { score -= 1.5; reasons.push(["neg", `Hauttemperatur +${nf(v.tempDelta, 1)} °C über Basis`]); }
    if (H?.debt > 120) { score -= .5; reasons.push(["neg", `Schlafdefizit der Woche: ${fmtH(H.debt)}`]); }
  }
  if (R?.last) { if (R.last.tsb < -30) { score -= 1; reasons.push(["neg", "Hohe Trainingsermüdung"]); } else if (R.acwr > 1.5) { score -= 1; reasons.push(["neg", "Belastungssprung im Training"]); } }
  const level = !n ? null : score >= .5 ? 3 : score > -1 ? 2 : score > -2.5 ? 1 : 0;
  const states = [["Erholung zuerst", "Mehrere Körpersignale sind deutlich negativ. Heute schonen und früh schlafen."], ["Angeschlagen", "Die Erholung ist nicht vollständig. Nur leichte Belastung."], ["Normal erholt", "Keine Auffälligkeiten."], ["Gut erholt", "Die Erholungswerte liegen über deinem Durchschnitt."]];
  return { level, state: level == null ? ["Noch keine Daten", "Sobald Schlaf und Ruhepuls synchronisiert sind, erscheint hier dein Status."] : states[level], reasons, ref };
}

// Die Gesundheitslage wirkt auf die Trainingsempfehlung: der schwächere Status zählt
function applyRecoveryToTraining(rs) {
  if (!R || rs.level == null || rs.level >= R.level) return;
  R.level = rs.level;
  R.state = [["Ruhetag", "Mehrere Erholungssignale sind negativ."], ["Locker bleiben", "Heute nur Z1–Z2 oder kurz."], ["Normal trainieren", "Geplantes Training ist okay."], ["Bereit für hart", "Gute Voraussetzungen für eine Qualitätseinheit."]][rs.level];
  // nur Signale ergänzen, die die Trainingsbereitschaft nicht schon kennt (HRV, Temperatur, Defizit)
  for (const r of rs.reasons) if (r[0] === "neg" && /HRV|Hauttemperatur|Defizit/.test(r[1])) R.reasons.push(r);
}

// ---------- Gemeinsame Bausteine ----------
const metricCard = (val, label, sub = "", cls = "") => `<div class="card ${cls}"><b>${val}</b><span>${label}</span>${sub ? `<small>${sub}</small>` : ""}</div>`;
const deltaTxt = (v, b, unit, d = 0, invert = false) => { if (v == null || !b) return ""; const x = v - b.m; if (Math.abs(x) < (d ? .05 : .5)) return `<span class="muted">wie üblich</span>`; const good = invert ? x < 0 : x > 0; return `<span class="${good ? "up" : "down"}">${sg(x, d)} ${unit}</span> zum Basiswert`; };
const insightsHtml = (list) => list.length ? `<ul class="insights">${list.map((x) => `<li class="${x.cls}"><h3>${x.title}</h3><p>${x.text}</p><small>${x.meta}</small></li>`).join("")}</ul>` : `<p class="muted">Noch zu wenig Daten. Zusammenhänge erscheinen ab 4–6 Fällen je Vergleichsgruppe.</p>`;
const bandOf = (dates, fn) => { const lo = [], hi = [], mid = []; for (const d of dates) { const b = fn(d); mid.push(b ? b.m : null); lo.push(b ? b.m - b.spread : null); hi.push(b ? b.m + b.spread : null); } return { lo, hi, mid }; };
const bandSets = (band, color) => [
  { type: "line", label: "Normalbereich", data: band.hi, borderWidth: 0, pointRadius: 0, backgroundColor: color + "22", fill: "+1", spanGaps: true, order: 5 },
  { type: "line", label: "_lo", data: band.lo, borderWidth: 0, pointRadius: 0, fill: false, spanGaps: true, order: 5 },
];
const hideLo = { labels: { boxWidth: 10, boxHeight: 10, font: { size: 11 }, filter: (i) => !i.text.startsWith("_") }, position: "bottom" };
const hasAny = (key) => Object.values(HEALTH.vitals).some((v) => v[key] != null);

// ---------- Heute ----------
function viewHome() {
  const rs = recoveryStatus(), t = today(), d = HEALTH.days, v = HEALTH.vitals;
  const ref = rs.ref || t, day = d[ref] || {}, vt = v[ref] || {};
  const br = baseline(d, ref, "rhr"), bh = vbase("hrv", ref);
  const y = d[addDays(t, -1)] || {};
  const s = REC?.s;
  const all = [...(H?.insights || []), ...(I?.out || [])].sort((a, b) => (b.cls === "warn") - (a.cls === "warn") || (b.cls === "solid") - (a.cls === "solid"));
  const week = lastN(7).reverse();
  const loadOf = (dt) => P?.byDate?.[dt]?.load;
  const diaryFirst = diaryOpen() && new Date().getHours() >= 18; // abends steht die offene Frage oben
  document.getElementById("view").innerHTML = `
  ${H?.infection ? `<div class="alert"><b>Mögliches Infekt-Signal</b>${H.infection.join(", ")}. Mehrere Erholungswerte weichen gleichzeitig ab. Heute kein hartes Training, viel trinken, früh schlafen.</div>` : ""}
  <div class="heute">
    <section>
      <div class="state">${rs.state[0]}</div>
      <p class="state-sub">${rs.state[1]}</p>
      <ul class="reasons">${rs.reasons.map(([c, x]) => `<li class="${c}">${x}</li>`).join("")}</ul>
      <div class="stats">
        <div class="stat"><b>${fmtH(day.sleepMin)}</b><span>Schlaf${day.sleepScore ? `, Score ${day.sleepScore}` : ""}</span></div>
        <div class="stat"><b>${day.rhr ?? "–"}</b><span>Ruhepuls${br && day.rhr ? ` ${sg(day.rhr - br.m)}` : ""}</span></div>
        ${vt.hrv ? `<div class="stat"><b>${nf(vt.hrv)}</b><span>HRV ms${bh ? ` ${sg(vt.hrv - bh.m)}` : ""}</span></div>` : `<div class="stat"><b>${fmtH(day.deepMin)}</b><span>Tiefschlaf</span></div>`}
        <div class="stat"><b>${y.steps ? nf(y.steps) : "–"}</b><span>Schritte gestern</span></div>
      </div>
      ${rs.ref && rs.ref !== t ? `<p class="note">Werte vom ${fmtDate(rs.ref)}, die Uhr hat heute noch nicht synchronisiert.</p>` : ""}
    </section>
    <section>
      ${checkPanelHtml()}
      ${diaryFirst ? diaryPanelHtml() : ""}
      ${s ? `<div class="panel"${diaryFirst ? ` style="margin-top:10px"` : ""}><p class="kicker">Training heute</p>
        <div class="session" style="border-left-color:var(${s.color})"><div class="what">${s.what}</div><p class="how">${s.how}</p></div>
        <p class="note"><a href="#training">Begründung und Ausblick im Bereich Training</a></p></div>` : ""}
      ${H?.bedtime != null ? `<div class="panel" style="margin-top:10px"><p class="kicker">Heute Abend</p>
        <div class="what" style="font-family:var(--display);font-size:1.9rem;font-weight:700">Licht aus um ${fmtClock2(H.bedtime)}</div>
        <p class="note">Damit erreichst du deinen Schlafbedarf von ${fmtH(H.need)} bis zu deiner üblichen Aufwachzeit (${fmtClock2(H.wakeWork)}).${H.debt > 60 ? ` Wegen ${fmtH(H.debt)} Schlafdefizit der Woche 30 min früher.` : ""}</p></div>` : ""}
      ${diaryFirst ? "" : diaryPanelHtml()}
    </section>
  </div>
  <section>
    <div class="sechead"><h2>Letzte 7 Tage</h2></div>
    <div class="panel tablewrap"><table>
      <thead><tr><th>Tag</th><th class="num">Schlaf</th><th class="num">Score</th><th class="num">Ruhepuls</th>${hasAny("hrv") ? `<th class="num">HRV</th>` : ""}<th class="num">Schritte</th>${P?.ws?.length ? `<th class="num">Training</th>` : ""}</tr></thead>
      <tbody>${week.map((dt) => { const x = d[dt] || {}, w = v[dt] || {}; return `<tr><td>${fmtDate(dt, { weekday: "short", day: "2-digit", month: "2-digit" })}</td><td class="num">${fmtH(x.sleepMin)}</td><td class="num">${x.sleepScore ?? "–"}</td><td class="num">${x.rhr ?? "–"}</td>${hasAny("hrv") ? `<td class="num">${w.hrv ? nf(w.hrv) : "–"}</td>` : ""}<td class="num">${x.steps ? nf(x.steps) : "–"}</td>${P?.ws?.length ? `<td class="num">${loadOf(dt) ? nf(loadOf(dt)) : "–"}</td>` : ""}</tr>`; }).join("")}</tbody>
    </table><p class="note">Schlaf und Ruhepuls gehören zum Morgen nach der Nacht. Training = Belastungspunkte des Tages.</p></div>
  </section>
  <section>
    <div class="sechead"><h2>Wichtigste Erkenntnisse</h2></div>
    ${insightsHtml(all.slice(0, 3))}
    ${all.length > 3 ? `<details class="more"><summary>Alle ${all.length} Erkenntnisse</summary>${insightsHtml(all.slice(3))}</details>` : ""}
  </section>`;
  bindDiary();
}

// ---------- Schlaf ----------
function viewSleep() {
  const d = HEALTH.days, nights = Object.keys(d).filter((x) => d[x].sleepMin).sort();
  if (!nights.length) { document.getElementById("view").innerHTML = `<div class="empty"><h2>Noch keine Schlafdaten</h2><p class="muted">Sobald die Uhr Schlaf synchronisiert hat, erscheint er hier.</p></div>`; return; }
  const last = nights.at(-1), n = d[last], bs = baseline(d, last, "sleepMin");
  document.getElementById("view").innerHTML = `
  <section>
    <div class="sechead"><h2>Letzte Nacht</h2><span class="muted small">${fmtDate(last, { weekday: "long", day: "numeric", month: "long" })}</span></div>
    <div class="cards3">
      ${metricCard(fmtH(n.sleepMin), "Schlafdauer", deltaTxt(n.sleepMin, bs, "min"))}
      ${metricCard(n.sleepScore ?? "–", "Schlafscore", "")}
      ${metricCard(n.bed ? `${fmtClock2(clockH(n.bed))}–${fmtClock2(clockH(n.wake))}` : "–", "Im Bett", "")}
      ${metricCard(fmtH(n.deepMin), "Tiefschlaf", n.sleepMin ? `${nf(n.deepMin / n.sleepMin * 100)} %` : "")}
      ${metricCard(fmtH(n.remMin), "REM", n.sleepMin ? `${nf(n.remMin / n.sleepMin * 100)} %` : "")}
      ${metricCard(n.awakeMin != null ? `${n.awakeMin} min` : "–", "Wach", "")}
    </div>
    ${n.stages ? `<div class="panel" style="margin-top:12px">${hypnogram(n)}</div>` : ""}
  </section>
  <section>
    <div class="sechead"><h2>Dein Schlafkonto</h2></div>
    <div class="cards3">
      ${metricCard(fmtH(H.need), "Geschätzter Bedarf", H.needSource)}
      ${metricCard(H.debt == null ? "–" : H.debt <= 0 ? "ausgeglichen" : fmtH(H.debt), "Defizit 7 Nächte", H.debt > 60 ? `<span class="down">Nachholen über einige frühere Abende</span>` : "")}
      ${metricCard(H.bedSd != null ? `± ${nf(H.bedSd)} min` : "–", "Streuung Einschlafzeit", H.bedSd != null ? (H.bedSd <= 30 ? `<span class="up">sehr regelmäßig</span>` : H.bedSd <= 60 ? "mittel" : `<span class="down">unregelmäßig</span>`) : "")}
    </div>
    <div class="chartbox" style="margin-top:12px"><canvas id="cDebt"></canvas></div>
  </section>
  <section><div class="sechead"><h2>Dauer und Qualität</h2></div><p class="lead">Letzte 60 Nächte. Gestrichelt: dein geschätzter Bedarf.</p><div class="chartbox tall"><canvas id="cSleepDur"></canvas></div></section>
  <section><div class="sechead"><h2>Schlafrhythmus</h2></div><p class="lead">Jeder Balken reicht vom Einschlafen bis zum Aufwachen. Orange: Nächte vor Wochenendtagen.</p><div class="chartbox tall"><canvas id="cRhythm"></canvas></div></section>
  <section><div class="sechead"><h2>Nach Wochentag</h2></div><p class="lead">Median der letzten 90 Nächte, Wochentag = Morgen nach der Nacht.</p><div class="panel tablewrap"><table id="tWd"></table></div></section>
  <section><div class="sechead"><h2>Schlafphasen im Verlauf</h2></div><p class="lead">Anteil von Tief- und REM-Schlaf, gleitender 7-Tage-Schnitt.</p><div class="chartbox"><canvas id="cPhases"></canvas></div></section>
  <section><div class="sechead"><h2>Zusammenhänge</h2></div>${insightsHtml((H.insights || []).filter((x) => x.area === "schlaf"))}</section>`;

  // Defizit-Verlauf
  const d14 = lastN(14);
  mk("cDebt", { type: "bar", data: { labels: d14.map((x) => fmtDate(x, { weekday: "short" })), datasets: [{ label: "Abweichung vom Bedarf", data: d14.map((x) => d[x]?.sleepMin != null ? d[x].sleepMin - H.need : null), backgroundColor: d14.map((x) => (d[x]?.sleepMin ?? H.need) >= H.need ? css("--pos") : css("--neg")) }] },
    options: baseOpts({ plugins: { legend: { display: false }, tooltip: { callbacks: { title: (i) => fmtDate(d14[i[0].dataIndex], { weekday: "long", day: "numeric", month: "short" }), label: (c) => `${sg(c.parsed.y)} min zum Bedarf` } } },
      scales: { x: { title: ax("Nacht vor dem Tag"), grid: { display: false } }, y: { title: ax("Minuten zum Bedarf") } } }) });
  // Dauer und Score
  const s60 = lastN(60), sm = (k) => s60.map((x) => d[x]?.[k] != null ? d[x][k] / 60 : null);
  const light = s60.map((x) => d[x]?.sleepMin != null ? (d[x].sleepMin - (d[x].deepMin || 0) - (d[x].remMin || 0)) / 60 : null);
  mk("cSleepDur", { data: { labels: s60.map((x) => fmtDate(x)), datasets: [
      { type: "bar", label: "Tief", data: sm("deepMin"), backgroundColor: css("--indoor"), stack: "s", yAxisID: "y", order: 3 },
      { type: "bar", label: "REM", data: sm("remMin"), backgroundColor: css("--z2"), stack: "s", yAxisID: "y", order: 3 },
      { type: "bar", label: "Leicht", data: light, backgroundColor: css("--z1"), stack: "s", yAxisID: "y", order: 3 },
      { type: "line", label: "Bedarf", data: s60.map(() => H.need / 60), borderColor: css("--ink"), borderDash: [5, 4], borderWidth: 1, pointRadius: 0, yAxisID: "y", order: 1 },
      { type: "line", label: "Schlafscore", data: s60.map((x) => d[x]?.sleepScore ?? null), borderColor: css("--fatigue"), borderWidth: 2, pointRadius: 1.5, spanGaps: true, yAxisID: "y2", order: 2 },
    ] },
    options: baseOpts({ scales: { x: { stacked: true, title: ax("Morgen nach der Nacht"), grid: { display: false }, ticks: { maxTicksLimit: 8 } }, y: { stacked: true, title: ax("Schlaf (Stunden)") }, y2: { position: "right", min: 0, max: 100, grid: { display: false }, title: ax("Schlafscore") } },
      plugins: { legend: legendBottom, tooltip: { callbacks: { label: (c) => c.dataset.yAxisID === "y2" ? `Score ${c.parsed.y}` : `${c.dataset.label}: ${fmtH(c.parsed.y * 60)}` } } } }) });
  // Rhythmus: schwebende Balken Einschlafen bis Aufwachen
  const r30 = lastN(42).filter((x) => d[x]?.bed && d[x]?.wake);
  if (r30.length) mk("cRhythm", { type: "bar", data: { labels: r30.map((x) => fmtDate(x, { weekday: "short", day: "2-digit", month: "2-digit" })), datasets: [{ label: "Im Bett", data: r30.map((x) => { const b = bedH(d[x].bed); let w = clockH(d[x].wake); if (w + 24 <= b + 1) w += 48; else w += 24; return [b, w]; }), backgroundColor: r30.map((x) => isFree(x) ? css("--fatigue") : css("--z2")), borderRadius: 3 }] },
    options: baseOpts({ plugins: { legend: { display: false }, tooltip: { callbacks: { label: (c) => `${fmtClock2(c.raw[0])} bis ${fmtClock2(c.raw[1])}` } } },
      scales: { x: { title: ax("Morgen nach der Nacht"), grid: { display: false }, ticks: { maxTicksLimit: 8 } }, y: { reverse: true, min: Math.floor(Math.min(...r30.map((x) => bedH(d[x].bed)))) - 1, max: Math.ceil(Math.max(...r30.map((x) => clockH(d[x].wake) + 24))) + 1, title: ax("Uhrzeit"), ticks: { stepSize: 1, callback: (v) => fmtClock2(v) } } } }) });
  else document.getElementById("cRhythm").parentElement.innerHTML = `<p class="muted">Einschlaf- und Aufwachzeiten werden ab dem nächsten Sync gespeichert.</p>`;
  // Wochentage
  const n90 = nights.filter((x) => x > addDays(today(), -90)), rows = WD.map((w, i) => { const xs = n90.filter((x) => wdIdx(x) === i); const tm = xs.filter((x) => d[x].bed); return [w, xs.length, median(xs.map((x) => d[x].sleepMin)), median(xs.map((x) => d[x].sleepScore)), tm.length ? median(tm.map((x) => bedH(d[x].bed))) : null, tm.length ? median(tm.map((x) => clockH(d[x].wake))) : null]; });
  document.getElementById("tWd").innerHTML = `<thead><tr><th>Morgen</th><th class="num">Nächte</th><th class="num">Dauer</th><th class="num">Score</th><th class="num">Einschlafen</th><th class="num">Aufwachen</th></tr></thead><tbody>${rows.map(([w, c, du, sc, b, wk]) => `<tr><td>${w}</td><td class="num">${c}</td><td class="num">${fmtH(du)}</td><td class="num">${sc != null ? nf(sc) : "–"}</td><td class="num">${fmtClock2(b)}</td><td class="num">${fmtClock2(wk)}</td></tr>`).join("")}</tbody>`;
  // Phasenanteile
  const p90 = lastN(90), share = (k) => p90.map((x) => d[x]?.sleepMin && d[x][k] != null ? d[x][k] / d[x].sleepMin * 100 : null);
  const roll7 = (a) => a.map((_, i) => mean(a.slice(Math.max(0, i - 6), i + 1)));
  mk("cPhases", { type: "line", data: { labels: p90.map((x) => fmtDate(x)), datasets: [
      { label: "Tiefschlaf", data: roll7(share("deepMin")), borderColor: css("--indoor"), borderWidth: 2, pointRadius: 0, spanGaps: true, tension: .3 },
      { label: "REM", data: roll7(share("remMin")), borderColor: css("--z2"), borderWidth: 2, pointRadius: 0, spanGaps: true, tension: .3 },
    ] }, options: baseOpts({ scales: { x: { title: ax("Datum"), grid: { display: false }, ticks: { maxTicksLimit: 7 } }, y: { title: ax("Anteil am Schlaf (%)"), ticks: { callback: (v) => v + " %" } } },
      plugins: { legend: legendBottom, tooltip: { callbacks: { label: (c) => `${c.dataset.label}: ${nf(c.parsed.y)} %` } } } }) });
}

// Schlafphasen einer Nacht als SVG: Zeilen Wach, REM, Leicht, Tief; Uhrzeit ab Einschlafen
function hypnogram(n) {
  const st = n.stages, s0 = Math.min(...st.map((x) => x[1])), s1 = Math.max(...st.map((x) => x[2])) + 1, span = Math.max(1, s1 - s0);
  const rows = { 7: [0, "Wach", "--z4"], 8: [1, "REM", "--z2"], 4: [2, "Leicht", "--z1"], 5: [3, "Tief", "--indoor"] };
  const W = 640, L = 84, Rr = 12, rowH = 34, top = 8, X = (m) => L + (m - s0) / span * (W - L - Rr);
  const t0 = n.bed ? clockH(n.bed) : null, hours = [];
  if (t0 != null) { const first = Math.ceil(t0); for (let h = first; h <= t0 + span / 60; h++) hours.push(h); }
  return `<svg viewBox="0 0 ${W} ${top + 4 * rowH + 56}" class="hyp" role="img" aria-label="Schlafphasen der letzten Nacht">
    ${Object.values(rows).map(([i, l]) => `<text x="${L - 10}" y="${top + i * rowH + 23}" text-anchor="end" class="hl">${l}</text><line x1="${L}" x2="${W - Rr}" y1="${top + i * rowH + rowH}" y2="${top + i * rowH + rowH}" class="hg"/>`).join("")}
    ${st.map(([m, a, b]) => { const [i, , c] = rows[m]; return `<rect x="${X(a)}" y="${top + i * rowH + 3}" width="${Math.max(1, X(b + 1) - X(a))}" height="${rowH - 6}" rx="2" fill="var(${c})"/>`; }).join("")}
    ${hours.map((h) => { const x = X(s0 + (h - t0) * 60); return `<line x1="${x}" x2="${x}" y1="${top}" y2="${top + 4 * rowH}" class="hg"/><text x="${x}" y="${top + 4 * rowH + 22}" text-anchor="middle" class="hl">${fmtClock2(h)}</text>`; }).join("")}
    <text x="${(L + W) / 2}" y="${top + 4 * rowH + 48}" text-anchor="middle" class="hl">Uhrzeit</text>
  </svg>`;
}

// ---------- Körper ----------
function viewBody() {
  const d = HEALTH.days, v = HEALTH.vitals, hr = HEALTH.hrday, t = today();
  const ref = [t, addDays(t, -1)].find((x) => d[x]?.rhr || v[x]) || t;
  const br = baseline(d, ref, "rhr"), bh = vbase("hrv", ref);
  const cards = [
    metricCard(d[ref]?.rhr ?? "–", "Ruhepuls (bpm)", deltaTxt(d[ref]?.rhr, br, "bpm", 0, true)),
    hasAny("hrv") ? metricCard(v[ref]?.hrv ? nf(v[ref].hrv) : "–", "HRV nachts (ms)", deltaTxt(v[ref]?.hrv, bh, "ms")) : "",
    hasAny("tempDelta") ? metricCard(v[ref]?.tempDelta != null ? `${sg(v[ref].tempDelta, 1)} °C` : "–", "Hauttemperatur", "Abweichung zur eigenen Basis") : "",
    hasAny("spo2") ? metricCard(v[ref]?.spo2 ? `${v[ref].spo2} %` : "–", "SpO₂", v[ref]?.odi != null ? `ODI ${nf(v[ref].odi, 1)}` : "") : "",
    hasAny("stressAvg") ? metricCard(v[ref]?.stressAvg ?? "–", "Stress Ø", v[ref]?.stressMax ? `max ${v[ref].stressMax}` : "") : "",
    hasAny("readiness") ? metricCard(v[ref]?.readiness ?? "–", "Readiness (Zepp)", "") : "",
    hasAny("pai") ? metricCard(v[ref]?.paiTotal != null ? nf(v[ref].paiTotal) : "–", "PAI (7 Tage)", "") : "",
  ].filter(Boolean);
  const missing = ["hrv", "tempDelta", "spo2", "stressAvg"].filter((k) => !hasAny(k));
  document.getElementById("view").innerHTML = `
  <section><div class="sechead"><h2>Heute</h2><span class="muted small">${fmtDate(ref, { weekday: "long", day: "numeric", month: "long" })}</span></div>
    <div class="cards3">${cards.join("")}</div>
    ${missing.length === 4 ? `<p class="note">HRV, Hauttemperatur, SpO₂ und Stress hat die Zepp-Cloud bisher nicht geliefert. Sie erscheinen automatisch, sobald der Sync sie findet.</p>` : ""}
  </section>
  <section><div class="sechead"><h2>Ruhepuls</h2></div><p class="lead">Nacht-Ruhepuls der letzten 90 Tage. Das Band ist dein persönlicher Normalbereich (30-Tage-Median ± typische Schwankung).</p><div class="chartbox"><canvas id="cRhr"></canvas></div></section>
  ${hasAny("hrv") ? `<section><div class="sechead"><h2>HRV</h2></div><p class="lead">Herzfrequenzvariabilität im Schlaf. Höher ist besser erholt, wichtig ist die Abweichung vom eigenen Band.</p><div class="chartbox"><canvas id="cHrv"></canvas></div></section>` : ""}
  ${hasAny("tempDelta") ? `<section><div class="sechead"><h2>Hauttemperatur</h2></div><p class="lead">Abweichung von deiner Basis. Ab +0,3 °C zusammen mit erhöhtem Ruhepuls ein frühes Infektsignal.</p><div class="chartbox"><canvas id="cTemp"></canvas></div></section>` : ""}
  ${hasAny("spo2") ? `<section><div class="sechead"><h2>Sauerstoffsättigung</h2></div><div class="chartbox"><canvas id="cSpo2"></canvas></div></section>` : ""}
  ${hasAny("stressAvg") ? `<section><div class="sechead"><h2>Stress</h2></div><p class="lead">Tagesmittel und Abendwert (ab 18 Uhr), Skala 0–100.</p><div class="chartbox"><canvas id="cStress"></canvas></div></section>` : ""}
  <section><div class="sechead"><h2>Tagespuls</h2></div><p class="lead">Puls nach Uhrzeit: gestern gegen deinen Median der letzten 30 Tage.</p><div class="chartbox"><canvas id="cHrDay"></canvas></div></section>
  <section><div class="sechead"><h2>Bewegung im Alltag</h2></div><p class="lead">Schritte je Tag und Minuten mit Puls ab 100 bpm, letzte 30 Tage.</p><div class="chartbox"><canvas id="cSteps"></canvas></div></section>
  <section><div class="sechead"><h2>Zusammenhänge</h2></div>${insightsHtml((H.insights || []).filter((x) => x.area === "koerper"))}</section>
  <section><div class="sechead"><h2>Infekt-Warnung im Check</h2></div>${infectionCheckHtml()}</section>
  <section><div class="sechead"><h2>Alkohol und Erholung</h2></div>${alcoholHtml()}</section>`;
  bindAlcoholUpload();

  const d90 = lastN(90), lab = d90.map((x) => fmtDate(x));
  const rb = bandOf(d90, (x) => baseline(d, x, "rhr"));
  mk("cRhr", { data: { labels: lab, datasets: [...bandSets(rb, css("--neg")),
      { type: "line", label: "Ruhepuls", data: d90.map((x) => d[x]?.rhr ?? null), borderColor: css("--neg"), borderWidth: 2, pointRadius: 1.5, spanGaps: true, tension: .25, order: 1 }] },
    options: baseOpts({ plugins: { legend: hideLo }, scales: { x: { title: ax("Datum"), grid: { display: false }, ticks: { maxTicksLimit: 7 } }, y: { title: ax("Ruhepuls (bpm)") } } }) });
  if (hasAny("hrv")) { const hb = bandOf(d90, (x) => vbase("hrv", x)), hv = d90.map((x) => v[x]?.hrv ?? null);
    mk("cHrv", { data: { labels: lab, datasets: [...bandSets(hb, css("--ride")),
      { type: "line", label: "HRV", data: hv, borderColor: css("--ride"), borderWidth: 1, pointRadius: 2, spanGaps: true, order: 2 },
      { type: "line", label: "7-Tage-Schnitt", data: hv.map((_, i) => mean(hv.slice(Math.max(0, i - 6), i + 1))), borderColor: css("--ink"), borderWidth: 2, pointRadius: 0, spanGaps: true, tension: .3, order: 1 }] },
      options: baseOpts({ plugins: { legend: hideLo }, scales: { x: { title: ax("Datum"), grid: { display: false }, ticks: { maxTicksLimit: 7 } }, y: { title: ax("HRV (ms)") } } }) }); }
  if (hasAny("tempDelta")) mk("cTemp", { type: "bar", data: { labels: lab, datasets: [{ label: "Abweichung", data: d90.map((x) => v[x]?.tempDelta ?? null), backgroundColor: d90.map((x) => (v[x]?.tempDelta ?? 0) >= .3 ? css("--neg") : css("--z2")) }] },
    options: baseOpts({ plugins: { legend: { display: false }, tooltip: { callbacks: { label: (c) => `${sg(c.parsed.y, 2)} °C` } } }, scales: { x: { title: ax("Datum"), grid: { display: false }, ticks: { maxTicksLimit: 7 } }, y: { title: ax("Abweichung (°C)"), ticks: { callback: (x) => sg(x, 1) } } } }) });
  if (hasAny("spo2")) mk("cSpo2", { type: "line", data: { labels: lab, datasets: [{ label: "SpO₂", data: d90.map((x) => v[x]?.spo2 ?? null), borderColor: css("--run"), borderWidth: 2, pointRadius: 2, spanGaps: true }] },
    options: baseOpts({ plugins: { legend: { display: false } }, scales: { x: { title: ax("Datum"), grid: { display: false }, ticks: { maxTicksLimit: 7 } }, y: { suggestedMin: 90, max: 100, title: ax("SpO₂ (%)") } } }) });
  if (hasAny("stressAvg")) { const d30 = lastN(30);
    mk("cStress", { data: { labels: d30.map((x) => fmtDate(x)), datasets: [
      { type: "bar", label: "Tagesmittel", data: d30.map((x) => v[x]?.stressAvg ?? null), backgroundColor: css("--z3"), order: 2 },
      { type: "line", label: "Abend", data: d30.map((x) => v[x]?.stressEve ?? null), borderColor: css("--neg"), borderWidth: 2, pointRadius: 2, spanGaps: true, order: 1 }] },
      options: baseOpts({ scales: { x: { title: ax("Datum"), grid: { display: false }, ticks: { maxTicksLimit: 8 } }, y: { min: 0, max: 100, title: ax("Stress (0–100)") } } }) }); }
  // Tagespuls
  const hrDates = lastN(30).filter((x) => hr[x]?.h), yd = [addDays(t, -1), addDays(t, -2)].find((x) => hr[x]?.h);
  if (hrDates.length) {
    const med = Array.from({ length: 24 }, (_, h) => median(hrDates.map((x) => hr[x].h[h])));
    mk("cHrDay", { type: "line", data: { labels: Array.from({ length: 24 }, (_, h) => `${String(h).padStart(2, "0")}:00`), datasets: [
      { label: "Median 30 Tage", data: med, borderColor: css("--muted"), borderDash: [5, 4], borderWidth: 1.5, pointRadius: 0, spanGaps: true, tension: .3 },
      ...(yd ? [{ label: fmtDate(yd, { weekday: "long" }), data: hr[yd].h, borderColor: css("--neg"), borderWidth: 2, pointRadius: 2, spanGaps: true, tension: .3 }] : [])] },
      options: baseOpts({ scales: { x: { title: ax("Uhrzeit"), grid: { display: false }, ticks: { maxTicksLimit: 8 } }, y: { title: ax("Puls (bpm, Stundenmittel)") } } }) });
  } else document.getElementById("cHrDay").parentElement.innerHTML = `<p class="muted">Der Tagespuls wird beim nächsten Sync geladen.</p>`;
  const s30 = lastN(30), act = s30.map((x) => hr[x]?.bins ? Object.entries(hr[x].bins).filter(([b]) => Number(b) >= 100).reduce((s, [, m]) => s + m, 0) : null);
  mk("cSteps", { data: { labels: s30.map((x) => fmtDate(x)), datasets: [
      { type: "bar", label: "Schritte", data: s30.map((x) => d[x]?.steps ?? null), backgroundColor: css("--run") + "aa", yAxisID: "y", order: 2 },
      ...(act.some((x) => x != null) ? [{ type: "line", label: "Minuten ≥ 100 bpm", data: act, borderColor: css("--fatigue"), borderWidth: 2, pointRadius: 2, spanGaps: true, yAxisID: "y2", order: 1 }] : [])] },
    options: baseOpts({ scales: { x: { title: ax("Datum"), grid: { display: false }, ticks: { maxTicksLimit: 8 } }, y: { title: ax("Schritte"), beginAtZero: true }, ...(act.some((x) => x != null) ? { y2: { position: "right", beginAtZero: true, grid: { display: false }, title: ax("Minuten ≥ 100 bpm") } } : {}) } }) });
}

// ---------- Alkohol (manueller CSV-Import, kein Sync) ----------
// Checkmarks-Export mit Spalten Date, Value (Notes wird ignoriert). "NO" = an dem Kalendertag Alkohol, "YES…" = kein Alkohol.
function parseCheckmarks(text) {
  const rows = text.replace(/^\uFEFF/, "").split(/\r?\n/).filter((l) => l.trim());
  const head = (rows.shift() || "").split(",").map((h) => h.trim().replace(/^"|"$/g, "").toLowerCase());
  const iD = head.indexOf("date"), iV = head.indexOf("value");
  if (iD < 0 || iV < 0) throw new Error("Spalten Date und Value nicht gefunden");
  const out = {};
  for (const r of rows) {
    const f = r.split(","), d = (f[iD] || "").trim().replace(/^"|"$/g, ""), v = (f[iV] || "").trim().replace(/^"|"$/g, "").toUpperCase();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) continue;
    if (v === "NO") out[d] = 1; else if (v.startsWith("YES")) out[d] = 0;
  }
  return out;
}

// Verglichen wird die Nacht nach dem Kalendertag (Schlaf und Ruhepuls gehören zum Datum des Aufwachens).
// better: +1 = höher ist besser, −1 = niedriger ist besser
const ALC_METRICS = [
  { key: "rhr", label: "Ruhepuls", unit: "bpm", d: 1, better: -1, get: (n) => { const v = HEALTH.days[n]?.rhr, b = baseline(HEALTH.days, n, "rhr"); return v && b ? v - b.m : null; }, raw: (n) => HEALTH.days[n]?.rhr ?? null },
  { key: "hrv", label: "HRV nachts", unit: "ms", d: 1, better: 1, get: (n) => { const v = HEALTH.vitals[n]?.hrv, b = vbase("hrv", n); return v && b ? v - b.m : null; }, raw: (n) => HEALTH.vitals[n]?.hrv ?? null },
  { key: "sleepScore", label: "Schlafscore", unit: "Punkte", d: 0, better: 1, get: (n) => HEALTH.days[n]?.sleepScore ?? null },
  { key: "deepMin", label: "Tiefschlaf", unit: "min", d: 0, better: 1, get: (n) => HEALTH.days[n]?.deepMin ?? null },
  { key: "tempDelta", label: "Hauttemperatur", unit: "°C", d: 2, better: -1, get: (n) => HEALTH.vitals[n]?.tempDelta ?? null },
];

// Vergangenheit aus der CSV, ab Start des Tagebuchs aus der täglichen Abfrage. Tagebuch geht vor.
// Jede Menge > 0 (auch "kaum") zählt als Tag mit Alkohol, wie in der CSV.
function alcoholDays() {
  const out = { ...(HEALTH.alcohol || {}) };
  for (const [d, e] of Object.entries(HEALTH.diary || {})) if (e?.alc != null) out[d] = e.alc > 0 ? 1 : 0;
  return out;
}

function alcoholAnalysis() {
  const alc = alcoholDays(), dates = Object.keys(alc).sort();
  if (!dates.length) return null;
  const rows = ALC_METRICS.map((m) => {
    const pts = dates.map((d) => { const n = addDays(d, 1); return { a: alc[d], free: isFree(n), v: m.get(n), r: (m.raw || m.get)(n) }; })
      .filter((p) => p.v != null && isFinite(p.v));
    const yes = pts.filter((p) => p.a === 1), no = pts.filter((p) => p.a === 0);
    if (!pts.length) return { ...m, w: null, na: 0, nb: 0 };
    // Wochenend-Effekt herausrechnen: je Nachtart (vor Arbeitstag / vor freiem Tag) deren Mittelwert abziehen
    const mt = { true: mean(pts.filter((p) => p.free).map((p) => p.v)), false: mean(pts.filter((p) => !p.free).map((p) => p.v)) };
    const res = (p) => p.v - (mt[p.free] ?? 0);
    const w = welch(yes.map(res), no.map(res), 5);
    return { ...m, w, na: yes.length, nb: no.length, ma: mean(yes.map((p) => p.r)), mb: mean(no.map((p) => p.r)) };
  });
  return { from: dates[0], to: dates.at(-1), n: dates.length, nYes: dates.filter((d) => alc[d] === 1).length, nDiary: Object.values(HEALTH.diary || {}).filter((e) => e?.alc != null).length, rows };
}

function alcoholHtml() {
  const A = alcoholAnalysis();
  const up = DATA?.demo ? "" : `<p style="margin-top:12px"><label class="btn">CSV importieren<input type="file" id="alcFile" accept=".csv,text/csv" hidden></label> <span class="muted small" id="alcMsg"></span></p>`;
  const intro = `Neue Tage kommen aus dem Tagebuch im Reiter Heute. Für die Vergangenheit den Checkmarks-Export hochladen (Spalten Date und Value, „NO“ = an dem Kalendertag Alkohol). Verglichen wird jeweils die folgende Nacht.`;
  if (!A) return `<p class="lead">${intro}</p>${up}`;
  const fv = (r, x) => x == null ? "–" : r.key === "tempDelta" ? sg(x, 2) : nf(x, r.d);
  const solid = A.rows.filter((r) => r.w && Math.abs(r.w.t) >= 2 && r.w.diff * r.better < 0);
  const verdict = solid.length
    ? `Nach Tagen mit Alkohol belastbar schlechter: ${solid.map((r) => `${r.label} (${sg(r.w.diff, r.d)} ${r.unit})`).join(", ")}.`
    : A.rows.some((r) => r.w) ? "Bisher kein belastbarer Nachteil in der Nacht nach Tagen mit Alkohol." : "Noch zu wenig Nächte mit Messwerten für einen Vergleich.";
  const rows = A.rows.map((r) => {
    if (!r.w) return `<tr><td>${r.label}</td><td class="num">–</td><td class="num">–</td><td class="num">–</td><td class="muted small">zu wenig Fälle (${r.na} mit, ${r.nb} ohne)</td></tr>`;
    const worse = r.w.diff * r.better < 0, isSolid = Math.abs(r.w.t) >= 2;
    return `<tr><td>${r.label}</td><td class="num">${fv(r, r.mb)}</td><td class="num">${fv(r, r.ma)}</td>
      <td class="num ${isSolid ? (worse ? "down" : "up") : "muted"}">${sg(r.w.diff, r.d)} ${r.unit}</td>
      <td class="small">${isSolid ? `<b>${worse ? "schlechter" : "besser"}</b>, belastbar` : `${worse ? "schlechter" : "besser"}, nur Tendenz`}<br><span class="muted">${r.w.na} mit, ${r.w.nb} ohne</span></td></tr>`;
  }).join("");
  return `<p class="verdict">${verdict}</p>
    <div class="tablewrap" style="margin-top:12px"><table><thead><tr><th>Nacht danach</th><th class="num">ohne Alkohol Ø</th><th class="num">mit Alkohol Ø</th><th class="num">Unterschied</th><th>Aussage</th></tr></thead><tbody>${rows}</tbody></table></div>
    <p class="note">Unterschied bereinigt um den Wochenend-Effekt (Nächte vor freien Tagen werden getrennt verrechnet), Ruhepuls und HRV als Abweichung vom eigenen 30-Tage-Basiswert. Welch-Test, belastbar ab |t| ≥ 2. Erfasst: ${nf(A.n)} Tage vom ${fmtDate(A.from, { day: "2-digit", month: "2-digit", year: "numeric" })} bis ${fmtDate(A.to, { day: "2-digit", month: "2-digit", year: "numeric" })}, davon ${nf(A.nYes)} mit Alkohol${A.nDiary ? `, ${nf(A.nDiary)} Tage aus dem Tagebuch` : ""}. Zusammenhang, kein Beweis für Ursache.</p>${up}`;
}

function bindAlcoholUpload() {
  const inp = document.getElementById("alcFile"), msg = document.getElementById("alcMsg");
  if (!inp) return;
  inp.onchange = async () => {
    const f = inp.files[0]; if (!f) return;
    msg.textContent = "Lädt …";
    try {
      const days = parseCheckmarks(await f.text()), n = Object.keys(days).length;
      if (!n) throw new Error("Keine Zeilen mit Datum und NO/YES gefunden");
      const r = await fetch("/api/alcohol", { method: "POST", headers: { "content-type": "application/json", "x-key": getKey() || "" }, body: JSON.stringify({ days }) });
      if (r.status === 403) throw new Error("Schlüssel falsch, Seite neu laden");
      if (!r.ok) throw new Error(`Import fehlgeschlagen (HTTP ${r.status})`);
      HEALTH.alcohol = { ...(HEALTH.alcohol || {}), ...days };
      route();
      document.getElementById("alcMsg").textContent = `${nf(n)} Tage importiert.`;
    } catch (e) { msg.textContent = e.message; }
    finally { inp.value = ""; }
  };
}

// ---------- Beispieldaten ----------
function demoHealth(days) {
  const hrday = {}, vitals = {}, rnd = (a, b) => a + Math.random() * (b - a);
  for (const [date, x] of Object.entries(days)) {
    const free = isFree(date), wake = new Date(date + `T${free ? "08" : "06"}:${String(Math.floor(rnd(0, 50))).padStart(2, "0")}:00`).getTime() / 1000;
    x.wake = Math.round(wake); x.bed = Math.round(wake - x.sleepMin * 60 - x.awakeMin * 60);
    const st = []; let m = 0; while (m < x.sleepMin) { const len = Math.round(rnd(15, 60)), mode = [4, 5, 4, 8][st.length % 4]; st.push([mode, m, m + len - 1]); m += len; if (Math.random() < .2) { st.push([7, m, m + 4]); m += 5; } }
    x.stages = st;
    const h = Array.from({ length: 24 }, (_, i) => Math.round((i < 7 ? x.rhr + 3 : i < 9 ? 75 : i < 18 ? 80 : 72) + rnd(-5, 8)));
    hrday[date] = { h, min: x.rhr - 2, max: 150, n: 1300, bins: { 60: 400, 70: 500, 80: 300, 90: 60, 100: Math.round(rnd(5, 50)), 110: 10 } };
    vitals[date] = { hrv: Math.round(rnd(38, 58) - (x.rhr - 54) * 2), tempDelta: Math.round(rnd(-.3, .25) * 100) / 100, stressAvg: Math.round(rnd(20, 45)), stressEve: Math.round(rnd(15, 55)), stressMax: Math.round(rnd(60, 90)), readiness: Math.round(rnd(50, 85)), spo2: Math.round(rnd(94, 98)) };
  }
  // Erfundene Alkohol-Tage, häufiger Fr/Sa, mit leicht schlechterer Folgenacht
  const alcohol = {};
  for (const date of Object.keys(days)) {
    const wd = new Date(date + "T12:00:00").getDay(), a = Math.random() < (wd === 5 || wd === 6 ? .5 : .15) ? 1 : 0;
    alcohol[date] = a;
    const n = addDays(date, 1);
    if (a && days[n]) { if (days[n].rhr) days[n].rhr += 3; days[n].sleepScore = Math.max(40, (days[n].sleepScore || 75) - 6); days[n].deepMin = Math.round((days[n].deepMin || 60) * .8); }
    if (a && vitals[n]) { vitals[n].hrv -= 7; vitals[n].tempDelta = Math.round((vitals[n].tempDelta + .15) * 100) / 100; }
  }
  return { days, hrday, vitals, alcohol };
}
