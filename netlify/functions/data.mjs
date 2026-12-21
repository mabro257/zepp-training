import { getStore } from "@netlify/blobs";
import { authorized, forbidden, PRIVATE } from "../../lib/auth.mjs";
import { liteWorkout } from "../../lib/derive.mjs";
import { blobVersion } from "../../lib/version.mjs";

// Training: Einheiten ohne Verläufe (die kommen über /api/workout), dazu vorgerechnete Kennzahlen und Sync-Status.
// Keine Rohdaten (kein Ort, kein GPS). Nur mit Schlüssel (Header x-key).
// Header x-have = Stand der App; ist er aktuell, kommt nur { unchanged: true }.
export default async (req) => {
  if (!authorized(req)) return forbidden();
  const store = getStore("zepp");
  const version = await blobVersion(store, ["workouts", "meta"]);
  if (req.headers.get("x-have") === version) return Response.json({ unchanged: true, version }, { headers: PRIVATE });
  const db = (await store.get("workouts", { type: "json" })) || {};
  const meta = (await store.get("meta", { type: "json" })) || null;
  const workouts = Object.values(db).map(liteWorkout).sort((a, b) => (a.start || 0) - (b.start || 0));
  const { userId, eventsHost, ...publicMeta } = meta || {};
  return Response.json(
    { version, meta: meta ? { ...publicMeta, eventsHostFound: !!eventsHost && eventsHost !== "none" } : null, workouts },
    { headers: PRIVATE }
  );
};

export const config = { path: "/api/data" };
