import { timingSafeEqual } from "node:crypto";

// Lesezugriff nur mit SYNC_KEY im Header x-key (derselbe Schlüssel wie für den Sync-Button).
export function authorized(req) {
  const expected = process.env.SYNC_KEY;
  const given = req.headers.get("x-key") || "";
  if (!expected) return false;
  const a = Buffer.from(given), b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export const forbidden = () => new Response("Forbidden", { status: 403, headers: { "cache-control": "no-store" } });

// Antworten enthalten persönliche Daten: nie im CDN oder fremden Caches ablegen
export const PRIVATE = { "cache-control": "private, no-store" };
