// App: Routing, Laden, Sync, Start
const TABS = { heute: ["Heute", viewHome], schlaf: ["Schlaf", viewSleep], koerper: ["Körper", viewBody], training: ["Training", null], erkenntnisse: ["Erkenntnisse", viewInsights], einstellungen: ["Einstellungen", viewSettings] };

function route() {
  const h = location.hash.replace(/^#/, "") || "heute";
  const [tab, id] = h.split("/");
  const appbar = document.getElementById("appbar"), view = document.getElementById("view");
  const navTab = tab === "einheit" ? "training" : tab;
  document.querySelectorAll("nav.tabs a").forEach((a) => a.setAttribute("aria-current", a.dataset.tab === navTab ? "page" : "false"));
  appbar.classList.toggle("detail", tab === "einheit");
  document.getElementById("settingsBtn").setAttribute("aria-current", tab === "einstellungen" ? "page" : "false");
  document.getElementById("tip").hidden = true;
  destroyCharts();
  view.style.animation = "none"; void view.offsetWidth; view.style.animation = "";
  if (!TABS[tab] && tab !== "einheit") { location.hash = "#heute"; return; }
  if (tab === "training" || tab === "einheit") {
    if (!P || !P.ws.length) { document.getElementById("title").textContent = "Training"; view.innerHTML = emptyView(); return; }
    if (tab === "einheit" && P.byId[id]) viewDetail(P.byId[id]);
    else { document.getElementById("title").textContent = "Training"; renderTrain(id); }
  } else {
    document.getElementById("title").textContent = TABS[tab][0];
    SEL_DAY = null;
    TABS[tab][1](id);
  }
  window.scrollTo(0, 0);
}

function emptyView() {
  return `<div class="empty"><h2>Noch keine Trainingsdaten</h2><p class="muted">Der Sync läuft täglich um 8 und 10 Uhr. Mit dem Sync-Button oben rechts kannst du ihn sofort starten. Mit <a href="?demo">?demo</a> siehst du die App mit Beispieldaten.</p></div>`;
}

function renderMeta(meta, demo) {
  const info = document.getElementById("syncinfo"), banner = document.getElementById("banner");
  if (demo) { info.textContent = "Beispieldaten"; document.getElementById("syncBtn").disabled = true; return; }
  if (!meta) { info.textContent = "Noch kein Sync"; return; }
  info.innerHTML = meta.lastSuccess ? `Sync<br>${new Date(meta.lastSuccess).toLocaleString("de-DE", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}` : "Noch kein Sync";
  const msgs = [];
  if (meta.error === "token") msgs.push("Der Zepp-Token ist abgelaufen. Neues <code>apptoken</code> in Netlify unter ZEPP_APP_TOKEN hinterlegen, neu deployen und den Sync-Button antippen.");
  else if (meta.error) msgs.push(`Letzter Sync fehlgeschlagen: ${meta.error}`);
  if (meta.daysError) msgs.push(`Schlaf- und Ruhepulsdaten konnten nicht geladen werden: ${meta.daysError}`);
  if (!meta.error && (meta.detailsPending > 0 || meta.historyPending)) msgs.push("Die Historie wird noch nachgeladen. Der tägliche Sync erledigt das, schneller geht es mit dem Sync-Button.");
  banner.innerHTML = msgs.map((m) => `<div class="banner">${m}</div>`).join("");
}

function compute() {
  SICK = sickSet(HEALTH.checkins); // vor allen Basiswerten
  INF_LEVEL = infectionLevel(infectionCheck(HEALTH.signals || {})); // persönliche Infekt-Schwellen aus beantworteten Signalen
  DATA.days = HEALTH.days;
  P = prepare(DATA);
  if (P.ws.length) {
    P.perf = perfAnalysis(P);
    R = readiness(P); I = buildInsights(P); I.out.unshift(...P.perf.insights);
  } else { R = null; I = null; }
  H = healthAnalysis();
  STATUS = dayStatus(); // eine Tagesbewertung für Heute und Training
  if (R && STATUS.level != null) { R.level = STATUS.level; R.state = STATUS.state; }
  REC = P.ws.length ? recommend(P, R, I) : null;
}
function applyChartDefaults() {
  Chart.defaults.font.family = "Barlow, system-ui, sans-serif";
  Chart.defaults.color = css("--muted");
  Chart.defaults.borderColor = css("--line");
}

// Daten nur mit Schlüssel (SYNC_KEY), gespeichert nur auf diesem Gerät
const getKey = () => { try { return localStorage.getItem("syncKey"); } catch { return null; } };
const setKey = (k) => { try { k ? localStorage.setItem("syncKey", k) : localStorage.removeItem("syncKey"); } catch {} if (!k) store.clear(); };

// Gerätespeicher (IndexedDB): letzter Datenstand, damit die App beim Öffnen sofort etwas zeigt.
// Liegt nur in diesem Browser; „Schlüssel löschen“ in den Einstellungen leert ihn.
const store = {
  _db: null,
  open() { return this._db ||= new Promise((res, rej) => { const r = indexedDB.open("zepp", 1); r.onupgradeneeded = () => r.result.createObjectStore("kv"); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }); },
  async tx(mode, fn) { try { const db = await this.open(); return await new Promise((res, rej) => { const t = db.transaction("kv", mode), q = fn(t.objectStore("kv")); t.oncomplete = () => res(q?.result); t.onerror = () => rej(t.error); }); } catch { return undefined; } },
  get(k) { return this.tx("readonly", (s) => s.get(k)); },
  set(k, v) { return this.tx("readwrite", (s) => s.put(v, k)); },
  clear() { return this.tx("readwrite", (s) => s.clear()); },
};
const EMPTY_HEALTH = { days: {}, hrday: {}, vitals: {}, alcohol: {}, diary: {}, checkins: {}, signals: {} };

// Lädt nur, was sich seit dem letzten Stand geändert hat (Header x-have). Rückgabe: true, wenn etwas neu ist.
async function loadAll() {
  let key = getKey();
  for (let i = 0; i < 3; i++) {
    if (!key) { key = await askKey(); if (!key) throw new Error("Ohne Schlüssel keine Daten. Seite neu laden und SYNC_KEY eingeben"); setKey(key); }
    const q = `?t=${Date.now()}`, opt = (have) => ({ headers: { "x-key": key, ...(have ? { "x-have": have } : {}) } });
    const [a, b] = await Promise.all([fetch(`/api/data${q}`, opt(DATA?.version)), fetch(`/api/health${q}`, opt(HEALTH?.version))]);
    if (a.status === 403) { setKey(null); key = null; DATA = null; HEALTH = EMPTY_HEALTH; continue; }
    if (!a.ok) throw new Error(`/api/data HTTP ${a.status}`);
    const da = await a.json(), hb = b.ok ? await b.json() : null;
    let changed = false;
    if (!da.unchanged) { DATA = da; store.set("data", da); changed = true; }
    if (hb && !hb.unchanged) { HEALTH = hb; store.set("health", hb); changed = true; }
    if (!hb && !HEALTH?.days) HEALTH = EMPTY_HEALTH;
    return changed;
  }
  throw new Error("Schlüssel falsch. Seite neu laden und SYNC_KEY erneut eingeben");
}

// Neu zeichnen, ohne die Leseposition zu verlieren
function rerender() { const y = scrollY; route(); window.scrollTo(0, y); }

// Verläufe einer Einheit erst in der Detailansicht laden (Speicher, sonst Server)
async function fetchWorkoutSeries(w) {
  if (DATA?.demo || !w.hasSeries || w.hrSeries || w.speedSeries || w._seriesLoading) return;
  w._seriesLoading = true;
  try {
    let s = await store.get("s:" + w.id);
    if (!s) {
      const r = await fetch(`/api/workout?id=${encodeURIComponent(w.id)}`, { headers: { "x-key": getKey() || "" } });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      s = await r.json(); store.set("s:" + w.id, s);
    }
    Object.assign(w, { hrSeries: s.hrSeries, speedSeries: s.speedSeries, gapSeries: s.gapSeries });
    if (location.hash === `#einheit/${w.id}`) rerender();
  } catch { w._seriesError = true; if (location.hash === `#einheit/${w.id}`) rerender(); }
  finally { w._seriesLoading = false; }
}

// ---------- Manueller Sync ----------
function askKey() {
  const dlg = document.getElementById("keyDlg"), inp = document.getElementById("keyInput");
  inp.value = "";
  return new Promise((res) => {
    dlg.onclose = () => res(dlg.returnValue === "ok" && inp.value.trim() ? inp.value.trim() : null);
    dlg.showModal(); inp.focus();
  });
}
async function doSync() {
  const btn = document.getElementById("syncBtn"), info = document.getElementById("syncinfo");
  if (btn.classList.contains("busy") || DATA?.demo) return;
  let key = getKey();
  if (!key) { key = await askKey(); if (!key) return; setKey(key); }
  btn.classList.add("busy"); info.textContent = "Lädt …";
  const banner = document.getElementById("banner");
  try {
    let meta = null, added = 0;
    for (let i = 0; i < 20; i++) {
      const r = await fetch(`/api/sync?key=${encodeURIComponent(key)}&t=${Date.now()}`);
      if (r.status === 403) { setKey(null); throw new Error("Sync-Schlüssel ist falsch. Beim nächsten Tippen neu eingeben."); }
      if (!r.ok) throw new Error(`Sync fehlgeschlagen (HTTP ${r.status})`);
      meta = await r.json(); added += meta.added || 0;
      if (!meta.ok || (!meta.detailsPending && !meta.historyPending)) break;
      // Fortschritt in voller Breite unter der Kopfzeile, der Knopf bleibt kurz
      document.getElementById("syncProg")?.remove();
      banner.insertAdjacentHTML("afterbegin", `<div class="banner" id="syncProg">Ältere Daten werden nachgeladen, Durchgang ${i + 1}. Das kann ein paar Durchgänge dauern.</div>`);
    }
    await loadAll();
    renderMeta(DATA.meta, false); compute(); rerender();
    if (meta?.ok) banner.insertAdjacentHTML("afterbegin", `<div class="banner" id="syncOk">Aktualisiert${added ? `: ${added} neue Einheit${added > 1 ? "en" : ""}` : ""}.</div>`);
    setTimeout(() => document.getElementById("syncOk")?.remove(), 4000);
  } catch (e) {
    banner.insertAdjacentHTML("afterbegin", `<div class="banner">${e.message}</div>`);
    renderMeta(DATA?.meta, false);
  } finally { btn.classList.remove("busy"); document.getElementById("syncProg")?.remove(); }
}

async function init() {
  Chart.register(zoneBandsPlugin, marksPlugin);
  applyChartDefaults();
  document.getElementById("syncBtn").onclick = doSync;
  document.getElementById("settingsBtn").onclick = () => { location.hash = location.hash === "#einstellungen" ? "#heute" : "#einstellungen"; };
  registerSw();
  document.getElementById("back").onclick = () => { location.hash = "#training/einheiten"; };
  if (new URLSearchParams(location.search).has("demo")) { DATA = demoData(); HEALTH = demoHealth(DATA.days); }
  else {
    // Zuerst den gespeicherten Stand zeigen, danach im Hintergrund nur Änderungen holen
    const [cd, ch] = getKey() ? await Promise.all([store.get("data"), store.get("health")]) : [];
    if (cd && ch) { DATA = cd; HEALTH = ch; }
    else {
      try { await loadAll(); }
      catch (e) { showLoadError(e); return; }
    }
  }
  renderMeta(DATA.meta, DATA.demo);
  compute();
  window.addEventListener("hashchange", route);
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => { applyChartDefaults(); route(); });
  route();
  if (!DATA.demo) refreshInBackground();
}
function showLoadError(e) {
  document.getElementById("view").innerHTML = `<div class="empty"><h2>Daten nicht erreichbar</h2><p class="muted">${e.message}.${e.message.startsWith("/api") ? " Prüfe im Netlify-Log die Functions <code>data</code> und <code>health</code>." : ""}</p></div>`;
}
async function refreshInBackground() {
  try { if (await loadAll()) { renderMeta(DATA.meta, false); compute(); rerender(); } }
  catch (e) { if (!DATA) showLoadError(e); }
}
// Beim Zurückkehren in die App (z. B. vom Homescreen) auf Änderungen prüfen
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && DATA && !DATA.demo) refreshInBackground(); });
// Um 21 Uhr wechselt die Alkohol-Frage von klein auf groß, auch wenn die App offen bleibt
let lastDue = null;
const checkDue = () => { if (!DATA) return; const d = diaryDue(), was = lastDue; lastDue = d; if (was !== null && was !== d && /^#?(heute)?$/.test(location.hash)) rerender(); };
setInterval(checkDue, 60000);
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") checkDue(); });
init();
