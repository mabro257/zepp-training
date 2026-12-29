// ENTWURF Reiter Erkenntnisse: 1. Darauf achten  2. Was beeinflusst dich?  3. Alkohol  4. Entwicklung  5. Infekt-Warnung
// Sichtbar mit ?entwurf oder über den Link oben im Reiter. Texte und Fallzahlen stehen eingeklappt in jeder Zeile.
const insDraftOn = () => { if (new URLSearchParams(location.search).has("entwurf")) return true; try { return localStorage.getItem("insDraft") === "1"; } catch { return false; } };
function setInsDraft(on) {
  try { on ? localStorage.setItem("insDraft", "1") : localStorage.removeItem("insDraft"); } catch {}
  if (!on && new URLSearchParams(location.search).has("entwurf")) location.href = (DATA?.demo ? "?demo" : "./") + "#erkenntnisse"; else route();
}

// Balkenlänge: Unterschied im Verhältnis zur üblichen Schwankung (Effektstärke), dadurch über Einheiten hinweg vergleichbar.
// Volle Länge ab 1,2 (sehr großer Effekt), unter 3 % bleibt ein Strich sichtbar.
const effSize = (w) => Math.abs(w.t) * Math.sqrt(1 / w.na + 1 / w.nb);
const effWord = (d) => (d >= .8 ? "stark" : d >= .4 ? "spürbar" : "leicht");
const effBar = (d, cls) => `<span class="ef-bar" aria-hidden="true"><i class="${cls}" style="width:${Math.max(3, Math.min(100, d / 1.2 * 100))}%"></i></span>`;

const insRow = (name, sub, bar, val, cls, text, meta) => `<details class="ef"><summary><span class="ef-n"><b>${name}</b><small>${sub}</small></span>${bar}<span class="ef-v ${cls}">${val}</span></summary>
  <div class="ef-t"><p>${text}</p>${meta ? `<small>${meta}</small>` : ""}</div></details>`;

const effectRow = (x) => { const f = x.fx, cls = !f.solid ? "" : f.good ? "up" : "down";
  return insRow(f.cause, `${f.metric}, ${f.solid ? effWord(f.size) : "unsicher"}`, effBar(f.size, cls), f.val, cls || "muted", x.text, x.meta); };

const trendRow = (x) => { const f = x.fx, cls = f.good > 0 ? "up" : f.good < 0 ? "down" : "";
  return insRow(f.name, f.since, `<span class="ef-c">${f.from != null ? `<span class="muted">${f.from} →</span> ` : ""}<b>${f.to}</b></span>`, f.word, cls, x.text, x.meta); };

function alcoholDraftHtml() {
  const A = alcoholAnalysis();
  if (!A) return alcoholHtml();
  const rows = A.rows.filter((r) => r.n1.w).map((r) => { const w = r.n1.w, solid = isSolid(w, r), worse = w.diff * r.better < 0, still = isSolid(r.n2.w, r) && r.n2.w.diff * r.better < 0; return { r, w, solid, worse, still, size: effSize(w) }; }).sort((a, b) => b.solid - a.solid || b.size - a.size);
  const bad = rows.filter((x) => x.solid && x.worse), still = rows.filter((x) => x.still);
  const head = !rows.length ? "Noch zu wenig Nächte für einen Vergleich." : bad.length ? `${bad.length} von ${rows.length} Werten sind in der Nacht danach schlechter.${still.length ? ` In der zweiten Nacht noch: ${still.map((x) => x.r.label).join(", ")}.` : ""}` : "Bisher kein sicherer Nachteil in der Nacht danach.";
  const fv = (r, v) => v == null ? "–" : r.key === "tempDelta" ? sg(v, 2) : nf(v, r.d);
  // Nach Menge: Ruhepuls, gemeinsame Skala ab 0
  const dose = A.dose.map((g) => ({ g, c: g.cells.find(({ m }) => m.key === "rhr").c, m: g.cells.find(({ m }) => m.key === "rhr").m }));
  const max = Math.max(1, ...dose.map((x) => x.c.w?.diff || 0));
  return `<p class="ef-lead">${head}</p>
    <div class="ef-box">${rows.map(({ r, w, solid, worse, size }) => { const cls = !solid ? "" : worse ? "down" : "up";
      return insRow(r.label, solid ? effWord(size) : "unsicher", effBar(size, cls), withUnit(w.diff, r.unit, r.d), cls || "muted",
        `Ohne Alkohol im Schnitt ${fv(r, r.n1.mb)}, mit Alkohol ${fv(r, r.n1.ma)} ${r.unit}. Der Unterschied oben ist um den Wochenend-Effekt bereinigt.${r.n2.w ? ` Zweite Nacht: ${sg(r.n2.w.diff, r.d)} ${r.unit}${isSolid(r.n2.w, r) ? "" : " (unsicher)"}.` : ""}`, `${r.n1.na} Nächte mit gegen ${r.n1.nb} ohne Alkohol`); }).join("")}</div>
    ${A.nDiary ? `<h3 class="ef-h">Ruhepuls nach Menge</h3><div class="panel dose">${dose.map(({ g, c, m }) => { const ok = isSolid(c.w, m), v = c.w?.diff;
      return `<div><span>${g.label}<small>${nf(g.n)} Tag${g.n === 1 ? "" : "e"}</small></span>${v != null ? `<span class="ef-bar"><i class="${ok ? (v > 0 ? "down" : "up") : ""}" style="width:${Math.max(0, v) / max * 100}%"></i></span><b class="${ok ? (v > 0 ? "down" : "up") : "muted"}">${sg(v, 1)} bpm</b>` : `<em>${g.n < 5 ? `noch ${5 - g.n} Tag${5 - g.n === 1 ? "" : "e"} nötig` : "zu wenig Messwerte"}</em>`}</div>`; }).join("")}</div>` : ""}
    <details class="more"><summary>Alle Zahlen und Methode</summary>${alcoholHtml()}</details>`;
}

function infectionDraftHtml() {
  const c = infectionCheck();
  const head = c.answered ? `Richtig gewarnt: ${nf(c.hits)} von ${nf(c.answered)}.${c.missed ? ` ${nf(c.missed)}-mal warst du ohne Warnung krank.` : ""}` : c.signals ? `${nf(c.signals)} Warnung${c.signals === 1 ? "" : "en"}, noch ohne Antwort von dir.` : c.episodes ? `Noch keine Warnung, ${nf(c.missed)}-mal ohne Warnung krank.` : "Noch keine Warnung und keine Krankheitstage.";
  return `<p class="ef-lead">${head}</p><details class="more"><summary>Regel und Trefferquote</summary>${infectionCheckHtml()}</details>`;
}

function viewInsightsDraft() {
  const all = allInsights(), warn = all.filter((x) => x.cls === "warn");
  const eff = all.filter((x) => x.fx?.kind === "effect").sort((a, b) => b.fx.size - a.fx.size), trend = all.filter((x) => x.fx?.kind === "trend" && x.cls !== "warn");
  const bad = eff.filter((x) => x.fx.solid && !x.fx.good), good = eff.filter((x) => x.fx.solid && x.fx.good), open = eff.filter((x) => !x.fx.solid);
  const rest = all.filter((x) => !x.fx && x.cls !== "warn");
  const box = (list, fn) => `<div class="ef-box">${list.map(fn).join("")}</div>`;
  document.getElementById("view").innerHTML = `
  <p class="draftbar">Entwurf <button class="linkbtn" id="insDraftOff">Bisherige Ansicht</button></p>
  <section><div class="sechead"><h2>Darauf achten</h2></div>
    ${warn.length ? `<ul class="act">${warn.map((x) => `<li><details><summary><span><b>${x.fx?.head || x.title}</b><small>${x.fx?.act || ""}</small></span><span class="act-v">${x.fx?.big || ""}</span></summary><div class="ef-t"><p>${x.text}</p><small>${x.meta}</small></div></details></li>`).join("")}</ul>` : `<p class="ef-lead">Gerade nichts Auffälliges.</p>`}</section>
  <div class="heute">
    <section><div class="sechead"><h2>Was dich beeinflusst</h2></div>
      ${eff.length ? `${bad.length ? `<h3 class="ef-h">Danach schlechter</h3>${box(bad, effectRow)}` : ""}
      ${good.length ? `<h3 class="ef-h">Danach besser</h3>${box(good, effectRow)}` : ""}
      ${!bad.length && !good.length ? `<p class="ef-lead">Noch kein sicherer Zusammenhang.</p>` : ""}
      <p class="note">Längerer Balken: stärkere Wirkung, gemessen an deinen üblichen Schwankungen. Antippen zeigt Details.</p>
      ${open.length ? `<details class="more"><summary>Noch unsicher (${open.length})</summary>${box(open, effectRow)}<p class="note">Könnte auch Zufall sein. Mit mehr Daten klärt sich das.</p></details>` : ""}` : `<p class="ef-lead">Noch zu wenig Daten. Zusammenhänge erscheinen ab 4 bis 6 Fällen je Vergleichsgruppe.</p>`}</section>
    <section><div class="sechead"><h2>Alkohol</h2></div>${alcoholDraftHtml()}</section>
  </div>
  <div class="heute">
    ${trend.length || rest.length ? `<section><div class="sechead"><h2>Deine Entwicklung</h2></div>${trend.length ? box(trend, trendRow) : ""}${insightsHtml(rest).replace(/^<p.*$/, "")}</section>` : ""}
    <section><div class="sechead"><h2>Infekt-Warnung</h2></div>${infectionDraftHtml()}</section>
  </div>
  <details class="more"><summary>So wird gerechnet</summary><p class="note">Automatisch aus deinen Daten. Farbig: Der Unterschied ist mit rund 95 % Sicherheit kein Zufall. Grau: unsicher. „Leicht“, „spürbar“ und „stark“ beschreiben die Größe im Verhältnis zu deinen üblichen Schwankungen (ab 0,4 und 0,8 Standardabweichungen, voller Balken ab 1,2). Krankheitstage und die 3 Tage danach zählen nicht mit. Ein Zusammenhang ist kein Beweis für die Ursache.</p></details>`;
  document.getElementById("insDraftOff").onclick = () => setInsDraft(false);
}
