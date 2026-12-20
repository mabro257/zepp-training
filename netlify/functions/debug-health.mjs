import { getStore } from "@netlify/blobs";
import { fetchEvents, fetchBandDetail, EVENT_HOSTS } from "../../lib/zepp.mjs";

// Diagnose: welche Gesundheitsdaten liefert die Zepp-Cloud? /api/debug-health?key=<SYNC_KEY>
// Zeigt je Host und Event-Art die Anzahl Einträge und die Feldnamen des ersten Eintrags, keine Werte.
export default async (req) => {
  if (!process.env.SYNC_KEY || new URL(req.url).searchParams.get("key") !== process.env.SYNC_KEY) return new Response("Forbidden", { status: 403 });
  const meta = (await getStore("zepp").get("meta", { type: "json" })) || {};
  const uid = meta.userId || process.env.ZEPP_USER_ID;
  const to = Date.now(), from = to - 14 * 864e5, out = { userId: !!uid, eventsHost: meta.eventsHost, eventsFound: meta.eventsFound, eventsErrors: meta.eventsErrors, hosts: {} };
  for (const host of EVENT_HOSTS) {
    out.hosts[host] = {};
    for (const t of ["readiness", "all_day_stress", "blood_oxygen", "PaiHealthInfo"]) {
      try { const its = await fetchEvents(host, uid, t, from, to); out.hosts[host][t] = { items: its.length, keys: its[0] ? Object.keys(its[0]) : [] }; }
      catch (e) { out.hosts[host][t] = { error: String(e?.message || e) }; }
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
