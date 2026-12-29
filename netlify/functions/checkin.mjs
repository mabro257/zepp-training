import { openStore } from "../../lib/store.mjs";
import { authorized, forbidden, PRIVATE } from "../../lib/auth.mjs";

// Befinden zur Prüfung der Infekt-Warnung. Nur mit Schlüssel (Header x-key).
// POST { kind: "day", date, value: 0 | 1 | 2 }      0 = fit, 1 = angeschlagen, 2 = krank (am Tag des Signals oder jederzeit)
// POST { kind: "followup", date, value: 0 | 1 }     date = Tag des Signals; 1 = danach krank geworden
// value: null löscht den Eintrag.
const VALID = { day: [0, 1, 2], followup: [0, 1] };

export default async (req) => {
  if (!authorized(req)) return forbidden();
  if (req.method !== "POST") return new Response("Method Not Allowed", { status: 405 });
  let body;
  try { body = await req.json(); } catch { return new Response("Ungültiges JSON", { status: 400 }); }
  const { kind, date, value, manual } = body || {};
  if (!VALID[kind] || !/^\d{4}-\d{2}-\d{2}$/.test(date || "")) return new Response("kind oder date fehlt", { status: 400 });
  if (value !== null && !VALID[kind].includes(value)) return new Response("Ungültiger Wert", { status: 400 });
  const store = openStore();
  const c = (await store.get("checkins", { type: "json" })) || {};
  c[kind] ||= {};
  if (value === null) delete c[kind][date];
  else c[kind][date] = { value, at: new Date().toISOString(), ...(manual ? { manual: true } : {}) };
  await store.setJSON("checkins", c);
  return Response.json({ ok: true }, { headers: PRIVATE });
};

export const config = { path: "/api/checkin" };
