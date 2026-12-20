import { getStore } from "@netlify/blobs";
import { authorized, forbidden, PRIVATE } from "../../lib/auth.mjs";

// Training: Einheiten und Sync-Status. Keine Rohdaten (kein Ort, kein GPS). Nur mit Schlüssel (Header x-key).
export default async (req) => {
  if (!authorized(req)) return forbidden();
  const store = getStore("zepp");
  const db = (await store.get("workouts", { type: "json" })) || {};
  const meta = (await store.get("meta", { type: "json" })) || null;
  const workouts = Object.values(db)
    .map(({ raw, source, detailTries, detailVersion, tries2, tries3, tries4, ...w }) => w)
    .sort((a, b) => (a.start || 0) - (b.start || 0));
  const { userId, eventsHost, ...publicMeta } = meta || {};
  return Response.json(
    { meta: meta ? { ...publicMeta, eventsHostFound: !!eventsHost && eventsHost !== "none" } : null, workouts },
    { headers: PRIVATE }
  );
};

export const config = { path: "/api/data" };
