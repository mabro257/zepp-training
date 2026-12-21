import { getStore } from "@netlify/blobs";
import { fetchEvents, fetchBandDetail, parseEvents, EVENT_HOSTS } from "../../lib/zepp.mjs";

// Diagnose: welche Gesundheitsdaten liefert die Zepp-Cloud? /api/debug-health?key=<SYNC_KEY>[&all=1]
// Zeigt je Host, Event-Art und Untertyp die Anzahl Einträge und die Feldnamen, keine Messwerte.
// Ohne all=1 nur der gemerkte Host (sonst reicht die Laufzeit nicht).
const TYPES = ["readiness", "all_day_stress", "blood_oxygen", "PaiHealthInfo", "hrv", "HRV", "sleep_hrv"];
const HRV_KEYS = ["sleepHRV", "sleepHrv", "sleep_hrv", "hrv", "hrvValue", "avgHrv", "nightHrv"];
const parseJ = (v) => { if (v == null || typeof v === "object") return v; try { return JSON.parse(v); } catch { return null; } };

export default async (req) => {
  const url = new URL(req.url);
  if (!process.env.SYNC_KEY || url.searchParams.get("key") !== process.env.SYNC_KEY) return new Response("Forbidden", { status: 403 });
  const meta = (await getStore("zepp").get("meta", { type: "json" })) || {};
  const vitals = (await getStore("zepp").get("vitals", { type: "json" })) || {};
  const uid = meta.userId || process.env.ZEPP_USER_ID;
  const to = Date.now(), from = to - 14 * 864e5;
  const out = {
    userId: !!uid, eventsHost: meta.eventsHost, vitalsVersion: meta.vitalsVersion ?? null, evBackTo: meta.evBackTo, eventsFound: meta.eventsFound, eventsErrors: meta.eventsErrors,
    stored: { vitalsDays: Object.keys(vitals).length, hrvDays: Object.values(vitals).filter((v) => v.hrv != null).length, lastHrvDay: Object.keys(vitals).filter((d) => vitals[d].hrv != null).sort().at(-1) ?? null },
    hosts: {},
  };
  const hosts = url.searchParams.has("all") || !meta.eventsHost || meta.eventsHost === "none" ? EVENT_HOSTS : [meta.eventsHost];
  for (const host of hosts) {
    out.hosts[host] = {};
    for (const t of TYPES) {
      try {
        const its = await fetchEvents(host, uid, t, from, to);
        const bySub = {};
        for (const it of its) {
          const sub = String(it?.subtype ?? it?.subType ?? it?.sub_type ?? "-");
          const s = (bySub[sub] ||= { items: 0, keys: new Set(), nestedKeys: new Set(), withHrvField: 0 });
          s.items++;
          Object.keys(it || {}).forEach((k) => s.keys.add(k));
          const nested = { ...(parseJ(it?.data) && !Array.isArray(parseJ(it.data)) ? parseJ(it.data) : {}), ...(parseJ(it?.extra) || {}) };
          Object.keys(nested).forEach((k) => s.nestedKeys.add(k));
          if (HRV_KEYS.some((k) => it?.[k] != null || nested[k] != null)) s.withHrvField++;
        }
        const parsed = parseEvents(t, its);
        out.hosts[host][t] = {
          items: its.length,
          parsedHrvDays: Object.values(parsed).filter((v) => v.hrv != null).length,
          parsedSpo2Days: Object.values(parsed).filter((v) => v.spo2 != null).length,
          subtypes: Object.fromEntries(Object.entries(bySub).map(([k, s]) => [k, { items: s.items, withHrvField: s.withHrvField, keys: [...s.keys], nestedKeys: [...s.nestedKeys] }])),
        };
      } catch (e) { out.hosts[host][t] = { error: String(e?.message || e) }; }
    }
  }
  try {
    const d = new Date(), a = new Date(d - 3 * 864e5);
    const rows = await fetchBandDetail(a.toISOString().slice(0, 10), d.toISOString().slice(0, 10), uid);
    out.bandDetail = { rows: rows.length, keys: rows[0] ? Object.keys(rows[0]) : [], dataHrLength: rows[0]?.data_hr?.length ?? null };
  } catch (e) { out.bandDetail = { error: String(e?.message || e) }; }
  return Response.json(out, { headers: { "cache-control": "no-store" } });
};

export const config = { path: "/api/debug-health" };
