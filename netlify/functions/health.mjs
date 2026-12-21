import { getStore } from "@netlify/blobs";
import { authorized, forbidden, PRIVATE } from "../../lib/auth.mjs";
import { blobVersion } from "../../lib/version.mjs";

// Gesundheit: Tageswerte (Schlaf, Ruhepuls, Schritte), Tagespuls-Aggregate, Vitalwerte. Nur mit Schlüssel (Header x-key).
// Header x-have = Stand der App; ist er aktuell, kommt nur { unchanged: true }.
export default async (req) => {
  if (!authorized(req)) return forbidden();
  const store = getStore("zepp");
  const keys = ["days", "hrday", "vitals", "alcohol", "diary", "checkins", "signals"];
  const version = await blobVersion(store, keys);
  if (req.headers.get("x-have") === version) return Response.json({ unchanged: true, version }, { headers: PRIVATE });
  const vals = await Promise.all(keys.map(async (k) => (await store.get(k, { type: "json" })) || {}));
  return Response.json({ version, ...Object.fromEntries(keys.map((k, i) => [k, vals[i]])) }, { headers: PRIVATE });
};

export const config = { path: "/api/health" };
