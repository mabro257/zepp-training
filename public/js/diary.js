// Tagebuch: tägliche Frage nach Alkohol, Erinnerung per Push um 21 Uhr
const DIARY_OPTS = [[0, "Nein"], [1, "Kaum"], [2, "ca. 1,5 l Bier"], [3, "Noch mehr"]];
const diaryLabel = (alc) => DIARY_OPTS.find(([v]) => v === alc)?.[1] ?? "–";
let DIARY_DATE = null; // null = automatisch (heute, bis 5 Uhr früh gestern, falls offen)

function diaryTarget() {
  const t = today(), y = addDays(t, -1), D = HEALTH.diary || {};
  if (DIARY_DATE) return DIARY_DATE;
  return new Date().getHours() < 5 && !D[y] ? y : t;
}
const diaryOpen = () => !(HEALTH.diary || {})[today()];

function diaryPanelHtml() {
  const D = HEALTH.diary || {}, t = today(), y = addDays(t, -1), date = diaryTarget(), e = D[date];
  const dayWord = date === t ? "heute" : date === y ? "gestern" : `am ${fmtDate(date)}`;
  const other = date === t ? (D[y] ? "" : `<button class="linkbtn" data-diary-date="${y}">Gestern nachtragen</button>`) : `<button class="linkbtn" data-diary-date="${t}">Zu heute</button>`;
  return `<div class="panel diary" style="margin-top:10px"><p class="kicker">Tagebuch</p>
    <div class="q">Hast du ${dayWord} Alkohol getrunken?</div>
    <div class="choices" role="group" aria-label="Alkohol ${dayWord}">${DIARY_OPTS.map(([v, l]) => `<button type="button" data-alc="${v}" aria-pressed="${e?.alc === v}">${l}</button>`).join("")}</div>
    <div class="row"><span class="muted" id="diaryMsg">${e ? `Eingetragen: ${diaryLabel(e.alc)}` : "Noch nicht eingetragen"}</span>${other}</div>
    ${sickRowHtml()}
    <div class="row"><span class="muted" id="pushState"></span><button class="linkbtn" id="pushBtn" hidden></button><button class="linkbtn" id="pushTest" hidden>Test senden</button></div>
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
    try { await saveDiary(date, cur === v ? null : v); route(); }
    catch (err) { document.getElementById("diaryMsg").textContent = err.message; }
  });
  box.querySelectorAll("[data-diary-date]").forEach((b) => b.onclick = () => { DIARY_DATE = b.dataset.diaryDate === today() ? null : b.dataset.diaryDate; route(); });
  bindCheck();
  pushUi();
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

// Offene Fragen als Kasten im Reiter Heute (leer, wenn nichts offen ist)
function checkPanelHtml() {
  const day = checkins().day || {}, parts = [];
  if (H?.infection && !day[H.ref]) parts.push(`<p class="kicker">Infekt-Signal</p><div class="q">Wie fühlst du dich?</div>
    <div class="choices" style="grid-template-columns:repeat(3,1fr)" role="group" aria-label="Befinden">${FEEL.map(([v, l]) => `<button type="button" data-feel="${v}" data-date="${H.ref}">${l}</button>`).join("")}</div>
    <p class="note">Deine Antwort zeigt mit der Zeit, wie oft die Warnung bei dir stimmt.</p>`);
  const fu = openFollowups().at(-1);
  if (fu) parts.push(`<p class="kicker"${parts.length ? ` style="margin-top:16px"` : ""}>Nachfrage</p><div class="q">Am ${fmtDate(fu, { weekday: "long", day: "numeric", month: "numeric" })} gab es ein Infekt-Signal. Bist du danach krank geworden?</div>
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
  document.querySelectorAll("[data-followup]").forEach((b) => b.onclick = () => saveCheckin("followup", b.dataset.date, Number(b.dataset.followup)).then(route, fail));
  document.querySelectorAll("[data-sick]").forEach((b) => b.onclick = () => saveCheckin("day", today(), b.dataset.sick === "undo" ? null : 2, true).then(route, fail));
}

// Trefferquote: beantwortete Signale und Krankheitstage ohne Vorwarnung
function infectionCheck() {
  const sig = Object.keys(signalDays()).sort(), fu = checkins().followup || {}, day = checkins().day || {};
  // Treffer: Nachfrage mit Ja, sonst "krank" am Signaltag oder bis 3 Tage danach; offen, wenn nichts davon vorliegt
  const sickNear = (s) => Object.keys(day).some((d) => day[d].value === 2 && d >= s && d <= addDays(s, 3));
  // "fit/angeschlagen" am Signaltag zählt erst als Fehlalarm, wenn die Nachfragezeit (5 Tage) vorbei ist
  const hit = (s) => fu[s] ? fu[s].value === 1 : sickNear(s) ? true : day[s] && today() > addDays(s, 5) ? false : null;
  const answered = sig.filter((s) => hit(s) != null), hits = answered.filter(hit).length;
  // Krankheitsphasen: zusammenhängende Tage mit "krank"; erkannt, wenn ein Signal bis 3 Tage davor oder am ersten Tag lag
  const sickDays = Object.keys(day).filter((d) => day[d].value === 2).sort();
  const episodes = sickDays.filter((d, i) => i === 0 || sickDays[i - 1] !== addDays(d, -1));
  const missed = episodes.filter((d) => !sig.some((s) => s >= addDays(d, -3) && s <= d)).length;
  return { signals: sig.length, answered: answered.length, hits, episodes: episodes.length, missed };
}

function infectionCheckHtml() {
  const c = infectionCheck();
  if (!c.signals && !c.episodes) return `<p class="lead">Noch keine Infekt-Signale und keine Krankheitstage erfasst. Bei einem Signal fragt die App nach deinem Befinden und zwei Tage später, ob du krank geworden bist.</p>`;
  return `<div class="cards3">
      ${metricCard(nf(c.signals), "Infekt-Signale", c.answered < c.signals ? `${nf(c.signals - c.answered)} noch ohne Antwort` : "alle beantwortet")}
      ${metricCard(c.answered ? `${nf(c.hits)} von ${nf(c.answered)}` : "–", "danach krank", c.answered ? `${nf(c.answered - c.hits)} Fehlalarm${c.answered - c.hits === 1 ? "" : "e"}` : "")}
      ${metricCard(nf(c.missed), "Krank ohne Warnung", `${nf(c.episodes)} Krankheitsphase${c.episodes === 1 ? "" : "n"} gemeldet`)}
    </div>
    <p class="note">Erkannt heißt: Signal bis 3 Tage vor oder am ersten Krankheitstag. ${c.answered < 5 ? "Aussagekräftig ab etwa 5 beantworteten Signalen." : "Schwellen lassen sich jetzt auf dich abstimmen."}</p>`;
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
  if (DATA?.demo) { st.textContent = "Erinnerung um 21 Uhr: in den Beispieldaten aus"; return; }
  if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
    st.textContent = isIos() && !isStandalone() ? "Für die Erinnerung um 21 Uhr: Teilen → „Zum Home-Bildschirm“, dann die App von dort öffnen." : "Dieser Browser kann keine Push-Erinnerung.";
    return;
  }
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.getSubscription();
  const show = (text, label, fn, withTest) => { st.textContent = text; btn.hidden = !label; btn.textContent = label || ""; btn.onclick = fn; test.hidden = !withTest; };
  test.onclick = async () => { st.textContent = "Sende …"; try { const r = await pushApi("POST", { test: true }); st.textContent = r.sent ? "Test gesendet." : `Nicht gesendet${r.error ? `: ${r.error}` : ""}.`; } catch (e) { st.textContent = e.message; } };
  if (Notification.permission === "denied") return show("Benachrichtigungen sind für diese Seite blockiert. In den Browser-Einstellungen erlauben.", "", null, false);
  if (sub) return show("Erinnerung um 21 Uhr aktiv.", "Ausschalten", async () => {
    try { await pushApi("DELETE", { endpoint: sub.endpoint }); await sub.unsubscribe(); } catch (e) { st.textContent = e.message; return; }
    pushUi();
  }, true);
  show("Keine Erinnerung auf diesem Gerät.", "Erinnerung um 21 Uhr einschalten", async () => {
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
