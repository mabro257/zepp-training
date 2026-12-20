import { getStore } from "@netlify/blobs";
import { authorized, forbidden, PRIVATE } from "../../lib/auth.mjs";

// Gesundheit: Tageswerte (Schlaf, Ruhepuls, Schritte), Tagespuls-Aggregate, Vitalwerte. Nur mit Schlüssel (Header x-key).
export default async (req) => {
  if (!authorized(req)) return forbidden();
  const store = getStore("zepp");
  const [days, hrday, vitals] = await Promise.all(["days", "hrday", "vitals"].map(async (k) => (await store.get(k, { type: "json" })) || {}));
  return Response.json({ days, hrday, vitals }, { headers: PRIVATE });
};

export const config = { path: "/api/health" };
