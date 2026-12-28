// ENTWURF der neuen Heute-Seite. Nur sichtbar mit ?entwurf in der Adresse oder über den Schalter in den Einstellungen.
// Aufbau: 1. Wie fit bin ich?  2. Warum?  3. Was mache ich heute?  4. Eintragen  5. Woche  6. Eine Erkenntnis
const draftOn = () => { if (new URLSearchParams(location.search).has("entwurf")) return true; try { return localStorage.getItem("homeDraft") === "1"; } catch { return false; } };
const setDraft = (on) => { try { on ? localStorage.setItem("homeDraft", "1") : localStorage.removeItem("homeDraft"); } catch {} };

// Eine Zeile je Signal: Wert, Lage zum eigenen Normalbereich, Urteil in Worten. Grenzen wie in recoveryStatus().
// pos/lo/hi: Lage auf der Skala 0–1, lo–hi ist der Normalbereich
function signalRows(ref) {
  const d = HEALTH.days[ref] || {}, v = HEALTH.vitals[ref] || {}, rows = [];
  const clamp = (x) => Math.max(.03, Math.min(.97, x)), zPos = (z) => clamp(.5 + z / 6);
  if (d.sleepMin) { const diff = d.sleepMin - H.need;
    rows.push({ name: "Schlaf", href: "#schlaf", val: fmtH(d.sleepMin), pos: clamp(.5 + diff / 300), lo: .5 - 40 / 300, hi: .5 + 60 / 300,
      cls: diff <= -40 ? "neg" : "", low: true, word: diff <= -90 ? "deutlich zu kurz" : diff <= -40 ? "etwas zu kurz" : "ausreichend", sub: `Bedarf ${fmtH(H.need)}` }); }
  const br = baseline(HEALTH.days, ref, "rhr");
  if (d.rhr && br) { const z = (d.rhr - br.m) / br.spread;
    rows.push({ name: "Ruhepuls", href: "#koerper", val: `${d.rhr} bpm`, pos: zPos(z), lo: .5 - .75 / 6, hi: .5 + .75 / 6,
      cls: z >= .75 ? "neg" : "", word: z >= 1.5 ? "deutlich erhöht" : z >= .75 ? "leicht erhöht" : z <= -.5 ? "niedriger als sonst, gut" : "wie üblich", sub: `üblich ${nf(br.m)}` }); }
  const bh = vbase("hrv", ref);
  if (v.hrv && bh) { const z = (v.hrv - bh.m) / bh.spread;
    rows.push({ name: "HRV", tip: "hrv", href: "#koerper", val: `${nf(v.hrv)} ms`, pos: zPos(z), lo: .5 - .75 / 6, hi: .5 + .75 / 6,
      cls: z <= -.75 ? "neg" : "", low: true, word: z <= -1.5 ? "deutlich niedriger" : z <= -.75 ? "leicht niedriger" : z >= .75 ? "höher als sonst, gut" : "wie üblich", sub: `üblich ${nf(bh.m)}` }); }
  if (v.tempDelta != null) rows.push({ name: "Hauttemperatur", href: "#koerper", val: `${sg(v.tempDelta, 1)} °C`, pos: clamp(.5 + v.tempDelta / 1.2), lo: .25, hi: .75,
    cls: v.tempDelta >= .3 ? "neg" : "", word: v.tempDelta >= .3 ? "erhöht" : "wie üblich", sub: "zu deinem Schnitt" });
  // Bei hoher Ermüdung zeigt die Zeile die Ermüdung selbst, sonst läge ein roter Punkt im Normalbereich der Trainingsmenge
  if (R?.last && R.acwr != null) { const tired = R.last.tsb < -30, jump = R.acwr > 1.5;
    if (tired && !jump) rows.push({ name: "Ermüdung", href: "#training", val: nf(-R.last.tsb), pos: clamp((20 - R.last.tsb) / 80), lo: 0, hi: 50 / 80, cls: "neg", word: "hoch durch Training", sub: "Grenze 30" });
    else rows.push({ name: "Training", href: "#training", val: `${nf(R.acwr * 100)} %`, pos: clamp((R.acwr - .1) / 1.8), lo: .7 / 1.8, hi: 1.4 / 1.8,
      cls: jump ? "neg" : "", word: jump ? "zu schnell gesteigert" : R.acwr < .8 ? "weniger als üblich" : "im Rahmen", sub: "vom Üblichen" }); }
  return rows;
}

const signalHtml = (r) => `<li class="${r.cls}"><a href="${r.href}">
  <span class="sig-n"><b>${r.name}</b><em>${r.cls ? (r.low ? "▼ " : "▲ ") : ""}${r.word}</em></span>
  <span class="sig-bar" aria-hidden="true"><i style="left:${r.lo * 100}%;width:${(r.hi - r.lo) * 100}%"></i><u style="left:${r.pos * 100}%"></u></span>
  <span class="sig-v"><b>${r.val}</b><small>${r.sub}</small></span></a></li>`;

function weekHtml() {
  const d = HEALTH.days, week = lastN(7), need = H.need, max = Math.max(need, ...week.map((x) => d[x]?.sleepMin || 0)) * 1.05, t = today();
  const mins = (dt) => (P?.ws || []).filter((w) => w.date === dt).reduce((s, w) => s + w.durationSec / 60, 0);
  const tMax = Math.max(60, ...week.map(mins));
  const cells = (fn) => week.map((x) => `<td class="${x === t ? "now" : ""}">${fn(x)}</td>`).join("");
  const short = (min) => `${Math.floor(Math.round(min) / 60)}:${String(Math.round(min) % 60).padStart(2, "0")}`;
  return `<div class="panel"><table class="wk"><caption class="sr">Schlaf, Ruhepuls und Training der letzten 7 Tage</caption>
    <thead><tr>${week.map((x) => `<th scope="col" class="${x === t ? "now" : ""}">${x === t ? "Heute" : fmtDate(x, { weekday: "short" })}</th>`).join("")}</tr></thead>
    <tbody>
    <tr class="wl"><th scope="rowgroup" colspan="7">Schlaf in Stunden <span>Linie: Bedarf ${fmtH(need)}, orange: zu kurz</span></th></tr>
    <tr>${cells((x) => { const m = d[x]?.sleepMin; return `<div class="wb"><s style="bottom:${need / max * 100}%"></s>${m ? `<i class="${m - need <= -40 ? "low" : ""}" style="height:${m / max * 100}%"></i>` : ""}</div>${m ? short(m) : "–"}`; })}</tr>
    <tr class="wl"><th scope="rowgroup" colspan="7">Ruhepuls <span>▲ über deinem Normalbereich</span></th></tr>
    <tr>${cells((x) => { const r = d[x]?.rhr, b = baseline(d, x, "rhr"), up = r && b && (r - b.m) / b.spread >= .75; return r ? `<span class="${up ? "down" : ""}">${r}${up ? "&#8202;▲" : ""}</span>` : "–"; })}</tr>
    <tr class="wl"><th scope="rowgroup" colspan="7">Training in Stunden</th></tr>
    <tr>${cells((x) => { const m = mins(x); return `<div class="wb tr">${m ? `<i style="height:${m / tMax * 100}%"></i>` : ""}</div>${m ? short(m) : "–"}`; })}</tr>
    </tbody></table></div>`;
}

function viewHomeDraft() {
  const rs = STATUS || dayStatus(), t = today(), s = REC?.s, due = diaryDue();
  const rows = rs.ref ? signalRows(rs.ref) : [], neg = rows.filter((r) => r.cls);
  // Gründe in einem Satz; ohne auffällige Zeile die Gründe aus der Bewertung selbst
  const why = rs.sick ? "" : neg.length ? [...neg.map((r) => `${r.name} ${r.word}`), ...(H.debt > 120 ? [`${fmtH(H.debt)} Schlafdefizit in dieser Woche`] : [])].join(", ") : rs.level < 2 ? [...rs.reasons, ...(R?.reasons || [])].filter(([c]) => c === "neg").map(([, x]) => x).filter((x, i, a) => a.indexOf(x) === i).join(", ") : "";
  const last = DATA?.meta?.lastSuccess ? new Date(DATA.meta.lastSuccess) : null;
  // Bis zum Sync um 10 Uhr kann die Nacht unvollständig sein
  const early = !DATA?.demo && new Date().getHours() < 10 && rs.ref === t;
  const stand = rs.ref && rs.ref !== t ? `Werte vom ${fmtDate(rs.ref)}, für heute liegt noch nichts vor.` : early ? `Vorläufig${last ? `, Stand ${last.toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" })} Uhr` : ""}. Um 10 Uhr wird die Nacht noch einmal abgeglichen.` : "";
  const top = allInsights(), one = top[0];
  document.getElementById("view").innerHTML = `
  <p class="draftbar">Entwurf der neuen Heute-Seite <button class="linkbtn" id="draftOff">Bisherige Ansicht</button></p>
  ${H?.infection ? `<div class="alert"><b>Mögliches Infekt-Signal</b>${H.infection.join(", ")}. Heute kein hartes Training, viel trinken, früh schlafen.${feelHtml()}</div>` : ""}
  ${due ? `<section>${diaryPanelHtml(true)}</section>` : ""}
  <div class="heute">
    <div>
      <section>
        <div class="state">${rs.state[0]}</div>
        ${rs.level != null ? `<div class="lvl" role="img" aria-label="Stufe ${rs.level + 1} von 4">${[0, 1, 2, 3].map((i) => `<i class="${i === rs.level ? "on" : ""}"></i>`).join("")}</div>
        <div class="lvl-l" aria-hidden="true"><span>Erholen</span><span>Bereit für mehr</span></div>` : ""}
        <p class="state-sub">${rs.state[1]}</p>
        ${why ? `<p class="why"><b>Grund:</b> ${why}.</p>` : ""}
        ${stand ? `<p class="note">${stand}</p>` : ""}
      </section>
      ${rows.length ? `<section><div class="sechead"><h2>So steht dein Körper da</h2></div>
        <ul class="sig">${rows.map(signalHtml).join("")}</ul>
        <p class="note"><span class="sig-key"></span>Grauer Bereich: für dich normal. Punkt: ${rs.ref === t ? "heute" : `Wert vom ${fmtDate(rs.ref)}`}. Antippen zeigt den Verlauf.</p></section>` : ""}
    </div>
    <div>
      <section><div class="sechead"><h2>Dein Plan für heute</h2></div>
        <div class="panel plan">
          ${s ? `<div><span class="when">Training</span><div><b>${s.what}</b><p>${s.how}</p><a class="small" href="#training">Warum diese Empfehlung?</a></div></div>` : ""}
          ${H?.bedtime != null ? `<div><span class="when">Abend</span><div><b>Licht aus um ${fmtClock2(H.bedtime)}</b><p>So kommst du auf ${fmtH(H.need)} Schlaf bis ${fmtClock2(H.wakeWork)}.${H.debt > 60 ? ` 30 min früher als sonst, weil dir diese Woche ${fmtH(H.debt)} Schlaf fehlen.` : ""}</p></div></div>` : ""}
        </div>
        ${checkPanelHtml()}
        ${due ? "" : diaryPanelHtml()}
      </section>
    </div>
  </div>
  <section><div class="sechead"><h2>Deine Woche</h2></div>${weekHtml()}</section>
  ${one ? `<section><div class="sechead"><h2>Gut zu wissen</h2></div>${insightsHtml([one])}<p class="note"><a href="#erkenntnisse">Alle ${top.length} Erkenntnisse</a></p></section>` : ""}`;
  bindDiary();
  bindCheck();
  document.getElementById("draftOff").onclick = () => { setDraft(false); if (new URLSearchParams(location.search).has("entwurf")) location.href = DATA?.demo ? "?demo#heute" : "./#heute"; else route(); };
}
