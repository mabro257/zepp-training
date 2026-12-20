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
  const box = document.querySelector(".diary");
  if (!box) return;
  box.querySelectorAll("[data-alc]").forEach((b) => b.onclick = async () => {
    const date = diaryTarget(), v = Number(b.dataset.alc), cur = HEALTH.diary?.[date]?.alc;
    try { await saveDiary(date, cur === v ? null : v); route(); }
    catch (err) { document.getElementById("diaryMsg").textContent = err.message; }
  });
  box.querySelectorAll("[data-diary-date]").forEach((b) => b.onclick = () => { DIARY_DATE = b.dataset.diaryDate === today() ? null : b.dataset.diaryDate; route(); });
  pushUi();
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
