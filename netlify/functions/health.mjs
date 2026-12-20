import { getStore } from "@netlify/blobs";

// Gesundheit: Tageswerte (Schlaf, Ruhepuls, Schritte), Tagespuls-Aggregate, Vitalwerte.
export default async () => {
  const store = getStore("zepp");
  const [days, hrday, vitals] = await Promise.all(["days", "hrday", "vitals"].map(async (k) => (await store.get(k, { type: "json" })) || {}));
  return Response.json({ days, hrday, vitals }, { headers: { "cache-control": "public, max-age=300" } });
};

export const config = { path: "/api/health" };
