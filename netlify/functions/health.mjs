import { getStore } from "@netlify/blobs";
import { authorized, forbidden, PRIVATE } from "../../lib/auth.mjs";

// Gesundheit: Tageswerte (Schlaf, Ruhepuls, Schritte), Tagespuls-Aggregate, Vitalwerte. Nur mit Schlüssel (Header x-key).
export default async (req) => {
  if (!authorized(req)) return forbidden();
  const store = getStore("zepp");
  const keys = ["days", "hrday", "vitals", "alcohol", "diary", "checkins", "signals"];
  const vals = await Promise.all(keys.map(async (k) => (await store.get(k, { type: "json" })) || {}));
  return Response.json(Object.fromEntries(keys.map((k, i) => [k, vals[i]])), { headers: PRIVATE });
};

export const config = { path: "/api/health" };
