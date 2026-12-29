import { openStore } from "../../lib/store.mjs";
import { authorized, forbidden, PRIVATE } from "../../lib/auth.mjs";

// Tagebuch: "Hast du heute Alkohol getrunken?" Nur mit Schlüssel (Header x-key).
// POST { date: "YYYY-MM-DD", alc: 0 | 1 | 2 | 3 }  0 = nein, 1 = kaum, 2 = ca. 1,5 l Bier, 3 = noch mehr
// POST { date, alc: null } löscht den Eintrag des Tages.
export default async (req) => {
  if (!authorized(req)) return forbidden();
  const store = openStore();
  const diary = (await store.get("diary", { type: "json" })) || {};
  if (req.method === "GET") return Response.json({ diary }, { headers: PRIVATE });
  if (req.method !== "POST") return new Response("Method Not Allowed", { status: 405 });
  let body;
  try { body = await req.json(); } catch { return new Response("Ungültiges JSON", { status: 400 }); }
  const { date, alc } = body || {};
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || "")) return new Response("Datum fehlt", { status: 400 });
  if (alc === null) delete diary[date];
  else if ([0, 1, 2, 3].includes(alc)) diary[date] = { alc, at: new Date().toISOString() };
  else return new Response("alc muss 0–3 sein", { status: 400 });
  await store.setJSON("diary", diary);
  return Response.json({ ok: true, entry: diary[date] ?? null }, { headers: PRIVATE });
};

export const config = { path: "/api/diary" };
