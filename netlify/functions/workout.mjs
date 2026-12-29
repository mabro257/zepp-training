import { openStore } from "../../lib/store.mjs";
import { authorized, forbidden, PRIVATE } from "../../lib/auth.mjs";

// Verläufe einer Einheit (Puls, Tempo, steigungsbereinigtes Tempo) für die Detailansicht. Nur mit Schlüssel (Header x-key).
// GET /api/workout?id=<id>
export default async (req) => {
  if (!authorized(req)) return forbidden();
  const id = new URL(req.url).searchParams.get("id");
  if (!id) return new Response("id fehlt", { status: 400, headers: PRIVATE });
  const w = ((await openStore().get("workouts", { type: "json" })) || {})[id];
  if (!w) return new Response("Nicht gefunden", { status: 404, headers: PRIVATE });
  return Response.json({ id, hrSeries: w.hrSeries || null, speedSeries: w.speedSeries || null, gapSeries: w.gapSeries || null }, { headers: PRIVATE });
};

export const config = { path: "/api/workout" };
