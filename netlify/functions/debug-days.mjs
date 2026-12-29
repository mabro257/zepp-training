import { authorized, forbidden, PRIVATE } from "../../lib/auth.mjs";
import { openStore } from "../../lib/store.mjs";
import { fetchBandSummary, dayFromBandItem, fetchEvents, parseEvents, localDay } from "../../lib/zepp.mjs";

// Datenprüfung (Einstellungen): Welche Werte der letzten Tage liegen in der Zepp-Cloud, welche sind gespeichert?
// Antwortet nur mit vorhanden/fehlt, nie mit Messwerten. Nur mit Schlüssel (Header x-key).
const addDays = (s, n) => { const d = new Date(s + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const flags = (day, vit) => ({ sleep: day?.sleepMin != null, rhr: day?.rhr != null, hrv: vit?.hrv != null, temp: vit?.tempDelta != null });

export default async (req) => {
  if (!authorized(req)) return forbidden();
  const store = openStore(), today = localDay(Date.now());
  const [days, vitals, meta] = await Promise.all(["days", "vitals", "meta"].map(async (k) => (await store.get(k, { type: "json" })) || {}));
  const from = addDays(today, -2), to = addDays(today, 1), errors = [];
  const host = meta.eventsHost && meta.eventsHost !== "none" ? meta.eventsHost : null;
  const [band, events] = await Promise.all([
    fetchBandSummary(from, today, meta.userId).catch((e) => { errors.push(`Tageswerte: ${e?.message || e}`); return []; }),
    host ? fetchEvents(host, meta.userId, "readiness", Date.parse(from + "T00:00:00Z"), Date.parse(to + "T23:59:59Z")).catch((e) => { errors.push(`HRV: ${e?.message || e}`); return []; }) : [],
  ]);
  const cloudDays = {}, rows = {};
  for (const it of band) { const d = dayFromBandItem(it); if (!d) continue; rows[d.date] = (rows[d.date] || 0) + 1; cloudDays[d.date] = d; }
  const cloudVit = parseEvents("readiness", events);
  // Der Folgetag erscheint nur, wenn Zepp Werte dorthin datiert
  const dates = [today, addDays(today, -1), from];
  if (cloudVit[to]) dates.unshift(to);
  return Response.json({
    today, lastSync: meta.lastSuccess || null, errors,
    days: dates.map((date) => ({ date, entries: rows[date] || 0, cloud: flags(cloudDays[date], cloudVit[date]), stored: flags(days[date], vitals[date]) })),
  }, { headers: PRIVATE });
};

export const config = { path: "/api/debug-days" };
