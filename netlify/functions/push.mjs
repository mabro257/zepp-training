import { authorized, forbidden, PRIVATE } from "../../lib/auth.mjs";
import { openStore } from "../../lib/store.mjs";
import { pushConfigured, loadSubs, saveSubs, subId, sendAll, REMINDER } from "../../lib/push.mjs";
import { weeklySummary } from "../../lib/weekly.mjs";

const TZ = process.env.ZEPP_TZ || "Europe/Berlin";
const localDate = (sec) => new Intl.DateTimeFormat("sv-SE", { timeZone: TZ }).format(new Date(sec * 1000));

// Push-Abos verwalten. Nur mit Schlüssel (Header x-key).
// GET                              -> { configured, publicKey, count }
// POST { subscription }            -> Abo speichern
// POST { test: true }              -> Testnachricht an alle Abos
// DELETE { endpoint }              -> Abo entfernen
export default async (req) => {
  if (!authorized(req)) return forbidden();
  if (req.method === "GET") {
    const subs = await loadSubs();
    return Response.json({ configured: pushConfigured(), publicKey: process.env.VAPID_PUBLIC_KEY || null, count: Object.keys(subs).length }, { headers: PRIVATE });
  }
  let body;
  try { body = await req.json(); } catch { return new Response("Ungültiges JSON", { status: 400 }); }
  if (req.method === "POST" && body?.test) return Response.json(await sendAll({ ...REMINDER, body: "Test: So sieht die Erinnerung um 21 Uhr aus." }), { headers: PRIVATE });
  if (req.method === "POST" && body?.weekly) { // Wochenrückblick sofort senden
    const store = openStore();
    const [days, workouts, diary, checkins] = await Promise.all(["days", "workouts", "diary", "checkins"].map(async (k) => (await store.get(k, { type: "json" })) || {}));
    return Response.json(await sendAll(weeklySummary({ days, workouts, diary, checkins }, localDate(Date.now() / 1000), localDate)), { headers: PRIVATE });
  }
  const subs = await loadSubs();
  if (req.method === "POST") {
    const s = body?.subscription;
    if (!s?.endpoint || !/^https:\/\//.test(s.endpoint) || !s?.keys?.p256dh || !s?.keys?.auth) return new Response("Ungültiges Abo", { status: 400 });
    subs[subId(s.endpoint)] = { endpoint: s.endpoint, keys: { p256dh: s.keys.p256dh, auth: s.keys.auth } };
    await saveSubs(subs);
    return Response.json({ ok: true, count: Object.keys(subs).length }, { headers: PRIVATE });
  }
  if (req.method === "DELETE") {
    if (body?.endpoint) delete subs[subId(body.endpoint)];
    await saveSubs(subs);
    return Response.json({ ok: true, count: Object.keys(subs).length }, { headers: PRIVATE });
  }
  return new Response("Method Not Allowed", { status: 405 });
};

export const config = { path: "/api/push" };
