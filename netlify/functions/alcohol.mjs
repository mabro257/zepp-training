import { openStore } from "../../lib/store.mjs";
import { authorized, forbidden, PRIVATE } from "../../lib/auth.mjs";

// Manueller Import der Alkohol-Tage (Checkmarks-CSV, in der App geparst). Nur mit Schlüssel (Header x-key).
// Body: { days: { "YYYY-MM-DD": 1 | 0 } }, 1 = an dem Kalendertag Alkohol. Bestehende Tage werden überschrieben, andere bleiben.
export default async (req) => {
  if (!authorized(req)) return forbidden();
  if (req.method !== "POST") return new Response("Method Not Allowed", { status: 405 });
  let body;
  try { body = await req.json(); } catch { return new Response("Ungültiges JSON", { status: 400 }); }
  const entries = Object.entries(body?.days || {}).filter(([d, v]) => /^\d{4}-\d{2}-\d{2}$/.test(d) && (v === 0 || v === 1));
  if (!entries.length || entries.length > 10000) return new Response("Keine gültigen Tage", { status: 400 });
  const store = openStore();
  const alcohol = (await store.get("alcohol", { type: "json" })) || {};
  for (const [d, v] of entries) alcohol[d] = v;
  await store.setJSON("alcohol", alcohol);
  const dates = Object.keys(alcohol).sort();
  return Response.json({ imported: entries.length, total: dates.length, from: dates[0], to: dates.at(-1) }, { headers: PRIVATE });
};

export const config = { path: "/api/alcohol" };
