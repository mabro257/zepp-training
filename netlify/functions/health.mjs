import { openStore } from "../../lib/store.mjs";
import { authorized, forbidden, PRIVATE } from "../../lib/auth.mjs";
import { blobVersion, readVersioned } from "../../lib/version.mjs";

// Gesundheit: Tageswerte (Schlaf, Ruhepuls, Schritte), Tagespuls-Aggregate, Vitalwerte. Nur mit Schlüssel (Header x-key).
// Header x-have = Stand der App; ist er aktuell, kommt nur { unchanged: true }.
export default async (req) => {
  if (!authorized(req)) return forbidden();
  const store = openStore();
  const keys = ["days", "hrday", "vitals", "alcohol", "diary", "checkins", "signals"];
  const have = req.headers.get("x-have");
  if (have && have === await blobVersion(store, keys)) return Response.json({ unchanged: true, version: have }, { headers: PRIVATE });
  const { version, values } = await readVersioned(store, keys);
  return Response.json({ version, ...Object.fromEntries(keys.map((k) => [k, values[k] || {}])) }, { headers: PRIVATE });
};

export const config = { path: "/api/health" };
