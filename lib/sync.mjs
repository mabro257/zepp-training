import { getStore } from "@netlify/blobs";
import {
  TokenError, zeppGet, fetchSummaries, normalize, parseDetail, fetchBandSummary, dayFromBandItem,
  fetchBandDetail, hrDayFromDetail, fetchEvents, parseEvents, EVENT_HOSTS, localDay, localHour,
} from "./zepp.mjs";
import { infectionSignals } from "./infection.mjs";
import { sendAll } from "./push.mjs";

const iso = (d) => d.toISOString().slice(0, 10);
const addDays = (s, n) => { const d = new Date(s + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return iso(d); };
const minDate = (a, b) => (a < b ? a : b), maxDate = (a, b) => (a > b ? a : b);
const msOf = (d, end = false) => Date.parse(d + (end ? "T23:59:59Z" : "T00:00:00Z"));

const INFECTION_FROM_HOUR = 10; // zweiter Sync des Tages, siehe sync-scheduled.mjs
const DAYS_VERSION = 2; // 2 = mit Einschlaf-/Aufwachzeit, Phasen, Gehdistanz
const EVENT_TYPES = ["readiness", "all_day_stress", "blood_oxygen", "PaiHealthInfo"];
const VITALS_VERSION = 3; // 2 = HRV auch aus watch_score_data, fehlende Felder leer statt 0; 3 = SpO2 aus allen Untertypen; höhere Version lädt die Historie einmal neu

// Scheduled Functions haben 30 s Laufzeit, manuelle ca. 10 s. Alles Nachladen
// (Historie, Pulsverläufe) läuft in Etappen über mehrere Durchläufe.
export async function runSync({ budgetMs = 22000 } = {}) {
  const t0 = Date.now(), left = () => budgetMs - (Date.now() - t0);
  const store = getStore("zepp");
  const db = (await store.get("workouts", { type: "json" })) || {};
  const days = (await store.get("days", { type: "json" })) || {};
  const hrday = (await store.get("hrday", { type: "json" })) || {};
  const vitals = (await store.get("vitals", { type: "json" })) || {};
  const prevMeta = (await store.get("meta", { type: "json" })) || {};
  const meta = {
    ...Object.fromEntries(["userId", "daysVersion", "hrBackTo", "evBackTo", "eventsHost", "eventsHostCheckedAt", "eventsFound", "vitalsVersion", "infectionNotifiedFor", "followupNotifiedFor"].map((k) => [k, prevMeta[k] ?? null])),
    lastRun: new Date().toISOString(), ok: false,
  };
  meta.userId ||= process.env.ZEPP_USER_ID || null;
  const today = iso(new Date());

  try {
    // 1) Workout-Liste
    const known = new Set(Object.keys(db));
    const items = await fetchSummaries(known);
    let added = 0;
    for (const i of items) {
      const w = normalize(i);
      const prev = db[w.id];
      db[w.id] = { ...w, hrBins: prev?.hrBins ?? null, hrSeries: prev?.hrSeries ?? null, speedSeries: prev?.speedSeries ?? null, splits: prev?.splits ?? null, gapSeries: prev?.gapSeries ?? null, detailVersion: prev?.detailVersion ?? 0, tries4: prev?.tries4 ?? 0 };
      if (!prev) added++;
    }

    // 2) Tageswerte (Schlaf, Ruhepuls, Schritte). Neues Datenformat -> einmal komplette Historie
    const firstWorkout = Object.values(db).reduce((m, w) => (w.start && (!m || w.start < m) ? w.start : m), null);
    const known0 = Object.keys(days).sort()[0];
    let from;
    if (!known0) {
      from = addDays(today, -730);
      if (firstWorkout) from = maxDate(from, addDays(iso(new Date(firstWorkout * 1000)), -45));
    } else from = (meta.daysVersion || 0) < DAYS_VERSION ? known0 : addDays(today, -14);
    let daysUpdated = 0;
    try {
      for (let a = from; a <= today; a = addDays(a, 180)) {
        const rows = await fetchBandSummary(a, minDate(addDays(a, 179), today), meta.userId);
        for (const r of rows) {
          const d = dayFromBandItem(r);
          if (!d) continue;
          if (!meta.userId && d.uid) meta.userId = d.uid;
          const { date, uid, ...vals } = d;
          days[date] = vals;
          daysUpdated++;
        }
      }
      meta.daysVersion = DAYS_VERSION;
    } catch (e) {
      if (e instanceof TokenError) throw e;
      meta.daysError = String(e?.message || e);
    }
    const firstDay = Object.keys(days).sort()[0] || addDays(today, -30);

    // 3) Tagespuls: letzte 14 Tage, danach Historie rückwärts in 30-Tage-Fenstern
    let hrUpdated = 0;
    const takeHr = (rows) => { for (const r of rows) { const h = hrDayFromDetail(r); if (h) { const { date, ...v } = h; hrday[date] = v; hrUpdated++; } } };
    try {
      takeHr(await fetchBandDetail(addDays(today, -13), today, meta.userId));
      meta.hrBackTo ||= addDays(today, -14);
      while (meta.hrBackTo >= firstDay && left() > 2500) {
        const a = maxDate(addDays(meta.hrBackTo, -29), firstDay);
        takeHr(await fetchBandDetail(a, meta.hrBackTo, meta.userId));
        meta.hrBackTo = addDays(a, -1);
      }
    } catch (e) {
      if (e instanceof TokenError) throw e;
      meta.hrError = String(e?.message || e);
    }

    // 4) Gesundheits-Events. Regionalen Host einmal ermitteln (bei Misserfolg wöchentlich neu)
    const evErrors = {};
    // Neuer Parser: Historie einmal komplett neu lesen, Host neu suchen
    // Version 1 hat fehlende Felder als 0 gespeichert (Readiness 0, Hauttemperatur 0,00): alles verwerfen und neu laden.
    if ((meta.vitalsVersion || 0) < VITALS_VERSION) {
      for (const k of Object.keys(vitals)) delete vitals[k];
      meta.evBackTo = null;
      if (meta.eventsHost === "none") meta.eventsHost = null;
    }
    if (meta.userId && left() > 3000) {
      const stale = !meta.eventsHostCheckedAt || Date.now() - Date.parse(meta.eventsHostCheckedAt) > 7 * 864e5;
      if (!meta.eventsHost || (meta.eventsHost === "none" && stale)) {
        let fallback = null;
        for (const host of EVENT_HOSTS) {
          if (left() < 2500) break;
          try {
            const its = await fetchEvents(host, meta.userId, "readiness", msOf(addDays(today, -30)), msOf(today, true));
            fallback ||= host;
            if (its.length) { meta.eventsHost = host; break; }
          } catch (e) { evErrors[host] = String(e?.message || e); }
        }
        meta.eventsHost ||= fallback || "none";
        meta.eventsHostCheckedAt = new Date().toISOString();
      }
      if (meta.eventsHost && meta.eventsHost !== "none") {
        const take = async (a, b) => {
          for (const type of EVENT_TYPES) {
            try {
              const parsed = parseEvents(type, await fetchEvents(meta.eventsHost, meta.userId, type, msOf(a), msOf(b, true)));
              for (const [d, v] of Object.entries(parsed)) vitals[d] = { ...(vitals[d] || {}), ...v };
            } catch (e) { evErrors[type] = String(e?.message || e); }
          }
        };
        await take(addDays(today, -13), today);
        meta.evBackTo ||= addDays(today, -14);
        while (meta.evBackTo >= firstDay && left() > 3500) {
          const a = maxDate(addDays(meta.evBackTo, -29), firstDay);
          await take(a, meta.evBackTo);
          meta.evBackTo = addDays(a, -1);
        }
        const cnt = (k) => Object.values(vitals).filter((v) => v[k] != null).length;
        meta.eventsFound = { hrv: cnt("hrv"), hauttemperatur: cnt("tempDelta"), readiness: cnt("readiness"), stress: cnt("stressAvg"), spo2: cnt("spo2"), pai: cnt("pai") };
      }
    }
    if (Object.keys(evErrors).length) meta.eventsErrors = evErrors;

    // 5) Pulsverläufe je Workout, solange Zeit bleibt
    const pending = Object.values(db)
      .filter((w) => (w.detailVersion || 0) < 4 && (w.tries4 || 0) < 3)
      .sort((a, b) => (b.start || 0) - (a.start || 0));
    let fetched = 0;
    for (const w of pending) {
      if (left() < 1500) break;
      try {
        const d = await zeppGet("/v1/sport/run/detail.json", { trackid: w.id, source: w.source });
        const p = parseDetail(d);
        Object.assign(w, { hrBins: p.bins, hrSeries: p.hrSeries, speedSeries: p.speedSeries, gapSeries: p.gapSeries, splits: p.splits });
        w.detailVersion = 4;
      } catch (e) {
        if (e instanceof TokenError) throw e;
        w.tries4 = (w.tries4 || 0) + 1;
      }
      fetched++;
    }

    await store.setJSON("workouts", db);
    await store.setJSON("days", days);
    await store.setJSON("hrday", hrday);
    await store.setJSON("vitals", vitals);
    meta.vitalsVersion = VITALS_VERSION; // erst nach dem Speichern, sonst bliebe bei einem Fehler der alte Stand
    const backPending = (meta.hrBackTo && meta.hrBackTo >= firstDay) || (meta.eventsHost && meta.eventsHost !== "none" && meta.evBackTo && meta.evBackTo >= firstDay);
    Object.assign(meta, {
      ok: true, added,
      total: Object.keys(db).length,
      days: Object.keys(days).length, daysUpdated,
      hrDays: Object.keys(hrday).length, hrUpdated,
      vitalsDays: Object.keys(vitals).length,
      detailsFetched: fetched,
      detailsPending: Math.max(0, pending.length - fetched),
      historyPending: !!backPending,
    });

    // 6) Infekt-Signal: merken (für die Trefferquote) und Push höchstens einmal je Messtag.
    // Erst ab 10 Uhr: Vorher kann die Nacht unvollständig sein und einen Fehlalarm auslösen, der die Trefferquote verfälscht.
    if (localHour(Date.now()) < INFECTION_FROM_HOUR) meta.infection = prevMeta.infection ?? null;
    else try {
      const localToday = localDay(Date.now());
      const signals = (await store.get("signals", { type: "json" })) || {};
      const checkins = (await store.get("checkins", { type: "json" })) || {};
      const inf = infectionSignals(days, vitals, localToday, { signals, checkins });
      meta.infection = inf ? inf.ref : null;
      meta.infectionLevel = inf?.level ?? meta.infectionLevel ?? 0;
      if (inf && !signals[inf.ref]) { signals[inf.ref] = inf.signals; await store.setJSON("signals", signals); }
      const alreadySick = [localToday, addDays(localToday, -1)].some((d) => checkins.day?.[d]?.value === 2);
      if (inf && !alreadySick && meta.infectionNotifiedFor !== inf.ref) {
        const r = await sendAll({ title: "Mögliches Infekt-Signal", body: `${inf.signals.join(", ")}. Wie fühlst du dich? Kurz in der App antworten.`, url: "/#heute", tag: "infection" });
        if (r.sent) meta.infectionNotifiedFor = inf.ref;
        meta.infectionPush = r;
      }
      // Nachfrage zwei Tage nach einem Signal, wenn noch nicht beantwortet
      const due = Object.keys(signals).filter((s) => addDays(s, 2) === localToday);
      if (due.length) {
        const fu = checkins.followup || {};
        const open = due.filter((s) => !fu[s] && meta.followupNotifiedFor !== s);
        if (open.length) {
          const r = await sendAll({ title: "Kurze Nachfrage", body: "Vor zwei Tagen gab es ein Infekt-Signal. Bist du krank geworden?", url: "/#heute", tag: "followup" });
          if (r.sent) meta.followupNotifiedFor = open.at(-1);
        }
      }
    } catch (e) { meta.infectionPushError = String(e?.message || e); }
  } catch (e) {
    meta.error = e instanceof TokenError ? "token" : String(e?.message || e);
  }

  meta.lastSuccess = meta.ok ? meta.lastRun : prevMeta.lastSuccess || null;
  await store.setJSON("meta", meta);
  return meta;
}
