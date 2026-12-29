// Tagebuch: tägliche Frage nach Alkohol, Erinnerung per Push um 21 Uhr
const DIARY_OPTS = [[0, "Nein"], [1, "Kaum"], [2, "ca. 1,5 l Bier"], [3, "Noch mehr"]];
const diaryLabel = (alc) => DIARY_OPTS.find(([v]) => v === alc)?.[1] ?? "–";
let DIARY_DATE = null; // null = automatisch (heute, bis 5 Uhr früh gestern, falls offen)
let DIARY_EDIT = false; // Antworten nach einem Eintrag nur auf Wunsch wieder zeigen

function diaryTarget() {
  const t = today(), y = addDays(t, -1), D = HEALTH.diary || {};
  if (DIARY_DATE) return DIARY_DATE;
  return new Date().getHours() < 5 && !D[y] ? y : t;
}
// Ab 21 Uhr (und nachts bis 5 Uhr, solange gestern offen ist) steht die Frage groß oben, vorher nur als kleine Zeile
const diaryDue = () => { const h = new Date().getHours(), D = HEALTH.diary || {}; return h >= 21 ? !D[today()] : h < 5 && !D[addDays(today(), -1)]; };

function diaryPanelHtml(first) {
  const D = HEALTH.diary || {}, t = today(), y = addDays(t, -1), date = diaryTarget(), e = D[date];
  const dayWord = date === t ? "heute" : date === y ? "gestern" : `am ${fmtDate(date)}`;
  const other = date === t ? (D[y] ? "" : `<button class="linkbtn" data-diary-date="${y}">Gestern nachtragen</button>`) : `<button class="linkbtn" data-diary-date="${t}">Zu heute</button>`;
  // Eingetragen: eine kurze Zeile statt aller Antworten
  if (e && !DIARY_EDIT) return `<div class="panel diary done"${first ? "" : ` style="margin-top:10px"`}>
    <div class="donerow"><span class="ok" aria-hidden="true">✓</span><div><p class="kicker">Tagebuch ${dayWord}</p><b>Alkohol: ${diaryLabel(e.alc)}</b></div>
      <button class="linkbtn" data-diary-edit>Ändern</button></div>
    ${other ? `<div class="row">${other}</div>` : ""}
    ${sickRowHtml()}
  </div>`;
  if (!diaryDue() && !DIARY_EDIT && !DIARY_DATE) return `<div class="panel diary small"${first ? "" : ` style="margin-top:10px"`}><p class="kicker">Tagebuch</p>
    <div class="row"><span class="muted">Heute Alkohol getrunken?</span><button class="linkbtn" data-diary-edit>Eintragen</button>${other}</div>
    ${sickRowHtml()}
  </div>`;
  return `<div class="panel diary"${first ? "" : ` style="margin-top:10px"`}><p class="kicker">Tagebuch</p>
    <div class="q">Hast du ${dayWord} Alkohol getrunken?</div>
    <div class="choices" role="group" aria-label="Alkohol ${dayWord}">${DIARY_OPTS.map(([v, l]) => `<button type="button" data-alc="${v}" aria-pressed="${e?.alc === v}">${l}</button>`).join("")}</div>
    <div class="row"><span class="muted" id="diaryMsg">${e ? `Eingetragen: ${diaryLabel(e.alc)}` : "Noch nicht eingetragen"}</span>${other}${DIARY_EDIT ? `<button class="linkbtn" data-diary-close>Schließen</button>` : ""}</div>
    ${sickRowHtml()}
  </div>`;
}

async function saveDiary(date, alc) {
  const D = (HEALTH.diary ||= {});
  const prev = D[date];
  D[date] = alc == null ? undefined : { alc, at: new Date().toISOString() };
  if (alc == null) delete D[date];
  if (DATA?.demo) return;
  try {
    const r = await fetch("/api/diary", { method: "POST", headers: { "content-type": "application/json", "x-key": getKey() || "" }, body: JSON.stringify({ date, alc }) });
    if (!r.ok) throw new Error(r.status === 403 ? "Schlüssel falsch, Seite neu laden" : `Speichern fehlgeschlagen (HTTP ${r.status})`);
  } catch (err) {
    if (prev) D[date] = prev; else delete D[date];
    throw err;
  }
}

function bindDiary() {
  const box = document.querySelector(".diary:not(.check)");
  if (!box) return;
  box.querySelectorAll("[data-alc]").forEach((b) => b.onclick = async () => {
    const date = diaryTarget(), v = Number(b.dataset.alc), cur = HEALTH.diary?.[date]?.alc;
    try { await saveDiary(date, cur === v ? null : v); DIARY_EDIT = false; rerender(); }
    catch (err) { document.getElementById("diaryMsg").textContent = err.message; }
  });
  box.querySelectorAll("[data-diary-date]").forEach((b) => b.onclick = () => { DIARY_DATE = b.dataset.diaryDate === today() ? null : b.dataset.diaryDate; DIARY_EDIT = false; rerender(); });
  box.querySelector("[data-diary-edit]")?.addEventListener("click", () => { DIARY_EDIT = true; rerender(); });
  box.querySelector("[data-diary-close]")?.addEventListener("click", () => { DIARY_EDIT = false; rerender(); });
}

// ---------- Befinden: Gegencheck der Infekt-Warnung ----------
const FEEL = [[0, "Fit"], [1, "Angeschlagen"], [2, "Krank"]];
const checkins = () => (HEALTH.checkins ||= {});
// Signal-Tage: vom Server gemerkt, plus das heutige aus der App-Berechnung
const signalDays = () => ({ ...(HEALTH.signals || {}), ...(H?.infection ? { [H.ref]: H.infection } : {}) });

function openFollowups() {
  const t = today(), fu = checkins().followup || {};
  return Object.keys(signalDays()).filter((s) => !fu[s] && t >= addDays(s, 2) && t <= addDays(s, 5)).sort();
}

// Frage nach dem Befinden direkt im Infekt-Hinweis oben im Reiter Heute
function feelHtml() {
  const e = (checkins().day || {})[H.ref];
  if (e) return `<p class="alert-row">Eingetragen: ${FEEL.find(([v]) => v === e.value)?.[1] ?? "–"}. <button class="linkbtn" data-feel-undo="${H.ref}">Ändern</button></p>`;
  return `<p class="alert-q">Wie fühlst du dich?</p><div class="choices" style="grid-template-columns:repeat(3,1fr)" role="group" aria-label="Befinden">${FEEL.map(([v, l]) => `<button type="button" data-feel="${v}" data-date="${H.ref}">${l}</button>`).join("")}</div>
    <p class="alert-row">Deine Antwort zeigt mit der Zeit, wie oft die Warnung bei dir stimmt.</p>`;
}

// Nachfrage 2–5 Tage nach einem Signal als Kasten im Reiter Heute (leer, wenn nichts offen ist)
function checkPanelHtml() {
  const parts = [];
  const fu = openFollowups().at(-1);
  if (fu) parts.push(`<p class="kicker">Nachfrage</p><div class="q">Am ${fmtDate(fu, { weekday: "long", day: "numeric", month: "numeric" })} gab es ein Infekt-Signal. Bist du danach krank geworden?</div>
    <div class="choices" role="group" aria-label="Krank geworden">${[[1, "Ja"], [0, "Nein"]].map(([v, l]) => `<button type="button" data-followup="${v}" data-date="${fu}">${l}</button>`).join("")}</div>`);
  return parts.length ? `<div class="panel diary check" style="margin-top:10px">${parts.join("")}</div>` : "";
}

// Zeile im Tagebuch-Kasten: jederzeit "Ich bin krank" melden
function sickRowHtml() {
  const e = (checkins().day || {})[today()];
  return e?.value === 2
    ? `<div class="row"><span class="muted">Heute als krank eingetragen.</span><button class="linkbtn" data-sick="undo">Zurücknehmen</button></div>`
    : `<div class="row"><span class="muted">Krank, ohne dass die App gewarnt hat?</span><button class="linkbtn" data-sick="1">Ich bin krank</button></div>`;
}

async function saveCheckin(kind, date, value, manual) {
  const c = checkins(); c[kind] ||= {};
  const prev = c[kind][date];
  if (value == null) delete c[kind][date]; else c[kind][date] = { value, at: new Date().toISOString(), ...(manual ? { manual: true } : {}) };
  if (DATA?.demo) return;
  try {
    const r = await fetch("/api/checkin", { method: "POST", headers: { "content-type": "application/json", "x-key": getKey() || "" }, body: JSON.stringify({ kind, date, value: value ?? null, manual: !!manual }) });
    if (!r.ok) throw new Error(r.status === 403 ? "Schlüssel falsch, Seite neu laden" : `Speichern fehlgeschlagen (HTTP ${r.status})`);
  } catch (err) { if (prev) c[kind][date] = prev; else delete c[kind][date]; throw err; }
}

function bindCheck() {
  const fail = (err) => { const m = document.getElementById("diaryMsg"); if (m) m.textContent = err.message; };
  document.querySelectorAll("[data-feel]").forEach((b) => b.onclick = () => saveCheckin("day", b.dataset.date, Number(b.dataset.feel)).then(route, fail));
  document.querySelectorAll("[data-feel-undo]").forEach((b) => b.onclick = () => saveCheckin("day", b.dataset.feelUndo, null).then(route, fail));
  document.querySelectorAll("[data-followup]").forEach((b) => b.onclick = () => saveCheckin("followup", b.dataset.date, Number(b.dataset.followup)).then(route, fail));
  document.querySelectorAll("[data-sick]").forEach((b) => b.onclick = () => saveCheckin("day", today(), b.dataset.sick === "undo" ? null : 2, true).then(route, fail));
}

// Trefferquote: beantwortete Signale und Krankheitstage ohne Vorwarnung.
// Gleiche Regel auf dem Server (lib/infection.mjs, infectionCheck), damit Push und App dieselben Schwellen nutzen.
function infectionCheck(sigs = signalDays()) {
  const sig = Object.keys(sigs).sort(), fu = checkins().followup || {}, day = checkins().day || {};
  // Treffer: Nachfrage mit Ja, sonst "krank" am Signaltag oder bis 3 Tage danach; offen, wenn nichts davon vorliegt
  const sickNear = (s) => Object.keys(day).some((d) => day[d].value === 2 && d >= s && d <= addDays(s, 3));
  // "fit/angeschlagen" am Signaltag zählt erst als Fehlalarm, wenn die Nachfragezeit (5 Tage) vorbei ist
  const hit = (s) => fu[s] ? fu[s].value === 1 : sickNear(s) ? true : day[s] && today() > addDays(s, 5) ? false : null;
  const answered = sig.filter((s) => hit(s) != null), hits = answered.filter(hit);
  // Krankheitsphasen: zusammenhängende Tage mit "krank"; erkannt, wenn ein Signal bis 3 Tage davor oder am ersten Tag lag
  const sickDays = Object.keys(day).filter((d) => day[d].value === 2).sort();
  const episodes = sickDays.filter((d, i) => i === 0 || sickDays[i - 1] !== addDays(d, -1));
  const missed = episodes.filter((d) => !sig.some((s) => s >= addDays(d, -3) && s <= d)).length;
  // Welche Einzelsignale bei echten Infekten und bei Fehlalarmen auftraten
  const parts = ["Ruhepuls", "Hauttemperatur", "HRV"].map((p) => ({ p,
    hit: hits.filter((s) => (sigs[s] || []).some((x) => x.startsWith(p))).length,
    miss: answered.filter((s) => !hit(s) && (sigs[s] || []).some((x) => x.startsWith(p))).length }));
  return { signals: sig.length, answered: answered.length, hits: hits.length, episodes: episodes.length, missed, parts };
}

// Persönliche Schwellen: ab 5 beantworteten Signalen strenger bei vielen Fehlalarmen, empfindlicher bei verpassten Infekten
const INF_LEVELS = {
  "-1": { rhrMin: 2.5, rhrK: 1.25, temp: .25, hrvK: 1.25, label: "empfindlicher", why: "Mehrere Krankheitsphasen kamen ohne Warnung." },
  "0": { rhrMin: 3, rhrK: 1.5, temp: .3, hrvK: 1.5, label: "Standard", why: "" },
  "1": { rhrMin: 4, rhrK: 2, temp: .4, hrvK: 2, label: "strenger", why: "Mindestens die Hälfte der Signale waren Fehlalarme." },
};
function infectionLevel(c) {
  if (c.answered < 5) return 0;
  if ((c.answered - c.hits) / c.answered >= .5) return 1;
  if (c.missed >= 2 && c.missed >= c.hits) return -1;
  return 0;
}
let INF_LEVEL = 0;
const infTh = () => INF_LEVELS[INF_LEVEL];

function infectionCheckHtml() {
  const c = infectionCheck(), th = infTh();
  const rule = `Warnung, wenn zwei von drei Signalen gleichzeitig auftreten: Ruhepuls mindestens ${nf(th.rhrMin, 1)} bpm über Basis, Hauttemperatur ab ${sg(th.temp, 2)} °C, HRV deutlich unter Basis. Schwellen: <b>${th.label}</b>.${th.why ? ` ${th.why}` : ""}`;
  if (!c.signals && !c.episodes) return `<p class="lead">Noch keine Infekt-Signale und keine Krankheitstage erfasst. Bei einem Signal fragt die App nach deinem Befinden und zwei Tage später, ob du krank geworden bist.</p><p class="note">${rule}</p>`;
  return `<div class="cards3">
      ${metricCard(nf(c.signals), "Infekt-Signale", c.answered < c.signals ? `${nf(c.signals - c.answered)} noch ohne Antwort` : "alle beantwortet")}
      ${metricCard(c.answered ? `${nf(c.hits)} von ${nf(c.answered)}` : "–", "danach krank", c.answered ? `${nf(c.answered - c.hits)} Fehlalarm${c.answered - c.hits === 1 ? "" : "e"}` : "")}
      ${metricCard(nf(c.missed), "Krank ohne Warnung", `${nf(c.episodes)} Krankheitsphase${c.episodes === 1 ? "" : "n"} gemeldet`)}
    </div>
    ${c.answered >= 3 ? `<div class="tablewrap" style="margin-top:12px"><table><thead><tr><th>Signal</th><th class="num">bei echten Infekten</th><th class="num">bei Fehlalarmen</th></tr></thead><tbody>
      ${c.parts.map((x) => `<tr><td>${x.p}</td><td class="num">${nf(x.hit)} von ${nf(c.hits)}</td><td class="num">${nf(x.miss)} von ${nf(c.answered - c.hits)}</td></tr>`).join("")}</tbody></table></div>` : ""}
    <p class="note">${rule} Erkannt heißt: Signal bis 3 Tage vor oder am ersten Krankheitstag. ${c.answered < 5 ? `Die Schwellen passen sich ab 5 beantworteten Signalen an, noch ${5 - c.answered}.` : ""}</p>`;
}

// ---------- Einstellungen ----------
function viewSettings() {
  const alc = HEALTH.alcohol || {}, csv = Object.keys(alc).sort(), di = Object.keys(HEALTH.diary || {}).filter((d) => HEALTH.diary[d]?.alc != null);
  const m = DATA?.meta, dt = (s) => fmtDate(s, { day: "2-digit", month: "2-digit", year: "numeric" });
  document.getElementById("view").innerHTML = `
  <section><div class="sechead"><h2>Benachrichtigungen</h2></div>
    <div class="panel">
      <p class="row-s"><span class="muted" id="pushState">Wird geprüft …</span></p>
      <p class="row-s"><button class="btn" id="pushBtn" hidden></button> <button class="linkbtn" id="pushTest" hidden>Test senden</button> <button class="linkbtn" id="pushWeekly" hidden>Wochenrückblick jetzt senden</button></p>
      <ul class="plain">
        <li><b>Tagebuch</b> um 21 Uhr, nur wenn der Tag noch offen ist</li>
        <li><b>Infekt-Signal</b> nach dem Sync um 10 Uhr, höchstens einmal am Tag</li>
        <li><b>Nachfrage</b> zwei Tage nach einem Signal, falls noch offen</li>
        <li><b>Wochenrückblick</b> sonntags um 19 Uhr</li>
      </ul>
      <p class="note">Gilt für dieses Gerät. Auf dem iPhone nur, wenn die App über Teilen → „Zum Home-Bildschirm“ installiert ist.</p>
    </div></section>
  <section><div class="sechead"><h2>Daten</h2></div>
    <div class="panel">
      <p><b>Sync</b>: ${DATA?.demo ? "Beispieldaten" : m?.lastSuccess ? `zuletzt ${new Date(m.lastSuccess).toLocaleString("de-DE", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })} Uhr` : "noch keiner"}. Automatisch täglich um 8 und 10 Uhr, sofort über den Knopf oben rechts.</p>
      <p style="margin-top:10px"><b>Alkohol-Historie</b>: ${csv.length ? `${nf(csv.length)} Tage aus der CSV gespeichert (${dt(csv[0])} bis ${dt(csv.at(-1))})` : "keine CSV-Daten gespeichert"}, ${nf(di.length)} Tage aus dem Tagebuch.</p>
      <p class="note">Ein erneuter Import ist nur nötig, wenn ältere Tage fehlen. Gespeicherte Tage bleiben erhalten, gleiche Tage werden überschrieben, das Tagebuch geht immer vor.</p>
      ${DATA?.demo ? "" : `<p style="margin-top:10px"><label class="btn">Checkmarks-CSV importieren<input type="file" id="alcFile" accept=".csv,text/csv" hidden></label> <span class="muted small" id="alcMsg"></span></p>`}
    </div></section>
  ${DATA?.demo ? "" : `<section><div class="sechead"><h2>Datenprüfung</h2></div>
    <div class="panel"><p>Fehlt heute ein Wert? Zeigt, ob er in der Zepp-Cloud liegt, gespeichert ist und in der App ankommt.</p><p style="margin-top:10px"><button class="btn" id="chkBtn">Prüfen</button></p><div id="chkOut" aria-live="polite"></div></div></section>`}
  <section><div class="sechead"><h2>Infekt-Warnung</h2></div>
    <div class="panel"><p>Schwellen: <b>${infTh().label}</b>. ${infTh().why || "Passt sich ab 5 beantworteten Signalen an."}</p><p class="note"><a href="#erkenntnisse">Trefferquote im Reiter Erkenntnisse</a></p></div></section>
  <section><div class="sechead"><h2>Zugriff</h2></div>
    <div class="panel"><p>${DATA?.demo ? "In den Beispieldaten ist kein Schlüssel nötig." : getKey() ? "Der Sync-Schlüssel ist auf diesem Gerät gespeichert." : "Kein Schlüssel gespeichert."}</p>
      ${!DATA?.demo && getKey() ? `<p style="margin-top:10px"><button class="linkbtn" id="keyForget">Schlüssel auf diesem Gerät löschen</button></p><p class="note">Beim nächsten Öffnen fragt die App erneut danach.</p>` : ""}
      <p class="note">${DATA?.demo ? `<a href="./">Zu deinen Daten</a>` : `<a href="?demo">App mit Beispieldaten ansehen</a>`}</p></div></section>`;
  bindAlcoholUpload();
  document.getElementById("chkBtn")?.addEventListener("click", checkData);
  const kf = document.getElementById("keyForget");
  if (kf) kf.onclick = async () => { setKey(null); await store.clear(); location.reload(); }; // Schlüssel und gespeicherte Daten weg
  pushUi();
}
// Datenprüfung: nur vorhanden (✓) oder fehlt (–), keine Messwerte
const CHK = [["sleep", "Schlaf"], ["rhr", "Ruhepuls"], ["hrv", "HRV"], ["temp", "Hauttemperatur"]];
function checkHtml(r) {
  const app = (date) => { const d = HEALTH.days[date] || {}, v = HEALTH.vitals[date] || {}; return { sleep: d.sleepMin != null, rhr: d.rhr != null, hrv: v.hrv != null, temp: v.tempDelta != null }; };
  const mark = (x) => (x ? "✓" : `<span class="down">–</span>`), now = r.days.find((x) => x.date === r.today), names = (f) => CHK.filter(([k]) => f(k)).map(([, n]) => n).join(", ");
  const a = app(r.today), noCloud = names((k) => !now.cloud[k]), noStore = names((k) => now.cloud[k] && !now.stored[k]), noApp = names((k) => now.stored[k] && !a[k]);
  const says = [
    r.errors.length ? `Abfrage unvollständig: ${r.errors.join("; ")}.` : "",
    noCloud && !r.errors.length ? `${noCloud}: Für heute noch nicht in der Zepp-Cloud.` : "",
    noStore ? `${noStore}: In der Cloud, aber noch nicht gespeichert. Oben rechts auf Sync tippen.` : "",
    noApp ? `${noApp}: Gespeichert, aber in der App noch alt. Seite neu laden.` : "",
    r.days[0].date > r.today ? "Zepp hat Werte auf morgen datiert." : "",
  ].filter(Boolean);
  return `<p style="margin-top:14px"><b>${says.length ? says.join("<br>") : "Für heute ist alles da."}</b></p>
    ${r.days.map((x) => { const y = app(x.date); return `<table style="margin-top:12px"><thead><tr><th>${x.date === r.today ? "Heute" : fmtDate(x.date)}</th><th class="num">Zepp-Cloud</th><th class="num">Gespeichert</th><th class="num">App</th></tr></thead>
      <tbody>${CHK.map(([k, n]) => `<tr><td>${n}</td><td class="num">${mark(x.cloud[k])}</td><td class="num">${mark(x.stored[k])}</td><td class="num">${mark(y[k])}</td></tr>`).join("")}</tbody></table>`; }).join("")}
    <p class="note">✓ vorhanden, – fehlt. Es werden keine Messwerte angezeigt.</p>`;
}
async function checkData() {
  const out = document.getElementById("chkOut"), btn = document.getElementById("chkBtn");
  btn.disabled = true; out.innerHTML = `<p class="note">Wird geprüft …</p>`;
  try {
    const r = await fetch("/api/debug-days", { headers: { "x-key": getKey() || "" } });
    if (!r.ok) throw new Error(r.status === 403 ? "Schlüssel falsch, Seite neu laden" : `Prüfung fehlgeschlagen (HTTP ${r.status})`);
    out.innerHTML = checkHtml(await r.json());
  } catch (e) { out.innerHTML = `<p class="note">${e.message}</p>`; }
  btn.disabled = false;
}
// ---------- Push ----------
const isIos = () => /iPhone|iPad|iPod/.test(navigator.userAgent);
const isStandalone = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
const b64u = (s) => { const p = "=".repeat((4 - s.length % 4) % 4), b = atob((s + p).replace(/-/g, "+").replace(/_/g, "/")); return Uint8Array.from(b, (c) => c.charCodeAt(0)); };

async function registerSw() {
  if (!("serviceWorker" in navigator)) return null;
  try { return await navigator.serviceWorker.register("/sw.js"); } catch { return null; }
}

async function pushUi() {
  const st = document.getElementById("pushState"), btn = document.getElementById("pushBtn"), test = document.getElementById("pushTest");
  if (!st) return;
  if (DATA?.demo) { st.textContent = "In den Beispieldaten sind Benachrichtigungen aus."; return; }
  if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
    st.textContent = isIos() && !isStandalone() ? "Für Benachrichtigungen: Teilen → „Zum Home-Bildschirm“, dann die App von dort öffnen." : "Dieser Browser kann keine Push-Erinnerung.";
    return;
  }
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.getSubscription();
  const weekly = document.getElementById("pushWeekly");
  const show = (text, label, fn, withTest) => { st.textContent = text; btn.hidden = !label; btn.textContent = label || ""; btn.onclick = fn; test.hidden = !withTest; if (weekly) weekly.hidden = !withTest; };
  if (weekly) weekly.onclick = async () => { st.textContent = "Sende …"; try { const r = await pushApi("POST", { weekly: true }); st.textContent = r.sent ? "Wochenrückblick gesendet." : `Nicht gesendet${r.error ? `: ${r.error}` : ""}.`; } catch (e) { st.textContent = e.message; } };
  test.onclick = async () => { st.textContent = "Sende …"; try { const r = await pushApi("POST", { test: true }); st.textContent = r.sent ? "Test gesendet." : `Nicht gesendet${r.error ? `: ${r.error}` : ""}.`; } catch (e) { st.textContent = e.message; } };
  if (Notification.permission === "denied") return show("Benachrichtigungen sind für diese Seite blockiert. In den Browser-Einstellungen erlauben.", "", null, false);
  if (sub) return show("Benachrichtigungen auf diesem Gerät aktiv.", "Ausschalten", async () => {
    try { await pushApi("DELETE", { endpoint: sub.endpoint }); await sub.unsubscribe(); } catch (e) { st.textContent = e.message; return; }
    pushUi();
  }, true);
  show("Auf diesem Gerät sind Benachrichtigungen aus.", "Einschalten", async () => {
    try {
      st.textContent = "Wird eingerichtet …";
      const cfg = await pushApi("GET");
      if (!cfg.configured || !cfg.publicKey) throw new Error("Push ist in Netlify noch nicht eingerichtet (VAPID-Schlüssel fehlen).");
      if ((await Notification.requestPermission()) !== "granted") throw new Error("Benachrichtigungen wurden nicht erlaubt.");
      const s = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64u(cfg.publicKey) });
      await pushApi("POST", { subscription: s.toJSON() });
      pushUi();
    } catch (e) { st.textContent = e.message; }
  }, false);
}

async function pushApi(method, body) {
  const r = await fetch("/api/push", { method, headers: { "content-type": "application/json", "x-key": getKey() || "" }, body: body ? JSON.stringify(body) : undefined });
  if (r.status === 403) throw new Error("Schlüssel falsch, Seite neu laden");
  if (!r.ok) throw new Error(`Push-Fehler (HTTP ${r.status})`);
  return r.json();
}
