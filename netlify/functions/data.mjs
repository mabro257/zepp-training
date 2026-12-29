import { openStore } from "../../lib/store.mjs";
import { authorized, forbidden, PRIVATE } from "../../lib/auth.mjs";
import { liteWorkout } from "../../lib/derive.mjs";
import { blobVersion, readVersioned } from "../../lib/version.mjs";

// Training: Einheiten ohne Verläufe (die kommen über /api/workout), dazu vorgerechnete Kennzahlen und Sync-Status.
// Keine Rohdaten (kein Ort, kein GPS). Nur mit Schlüssel (Header x-key).
// Header x-have = Stand der App; ist er aktuell, kommt nur { unchanged: true }.
export default async (req) => {
  if (!authorized(req)) return forbidden();
  const store = openStore();
  const keys = ["workouts", "meta"], have = req.headers.get("x-have");
  if (have && have === await blobVersion(store, keys)) return Response.json({ unchanged: true, version: have }, { headers: PRIVATE });
  const { version, values } = await readVersioned(store, keys);
  const db = values.workouts || {}, meta = values.meta;
  const workouts = Object.values(db).map(liteWorkout).sort((a, b) => (a.start || 0) - (b.start || 0));
  const { userId, eventsHost, ...publicMeta } = meta || {};
  return Response.json(
    { version, meta: meta ? { ...publicMeta, eventsHostFound: !!eventsHost && eventsHost !== "none" } : null, workouts },
    { headers: PRIVATE }
  );
};

export const config = { path: "/api/data" };
