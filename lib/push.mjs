import { createHash } from "node:crypto";
import { getStore } from "@netlify/blobs";
import webpush from "web-push";

// Web Push mit VAPID. Schlüssel nur aus Netlify-Umgebungsvariablen.
export const pushConfigured = () => !!(process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY);
const subject = () => process.env.VAPID_SUBJECT || "https://zepp-training.netlify.app";
export const subId = (endpoint) => createHash("sha256").update(endpoint).digest("hex").slice(0, 24);

export async function loadSubs() {
  return (await getStore("zepp").get("push-subs", { type: "json" })) || {};
}
export async function saveSubs(subs) {
  await getStore("zepp").setJSON("push-subs", subs);
}

// Sendet an alle Abos, entfernt abgelaufene (404/410). Gibt { sent, removed, failed } zurück.
export async function sendAll(payload) {
  if (!pushConfigured()) return { sent: 0, removed: 0, failed: 0, error: "VAPID-Schlüssel fehlen" };
  webpush.setVapidDetails(subject(), process.env.VAPID_PUBLIC_KEY, process.env.VAPID_PRIVATE_KEY);
  const subs = await loadSubs();
  let sent = 0, removed = 0, failed = 0;
  for (const [id, sub] of Object.entries(subs)) {
    try { await webpush.sendNotification(sub, JSON.stringify(payload), { TTL: 3 * 3600 }); sent++; }
    catch (e) {
      if (e?.statusCode === 404 || e?.statusCode === 410) { delete subs[id]; removed++; }
      else failed++;
    }
  }
  if (removed) await saveSubs(subs);
  return { sent, removed, failed };
}

export const REMINDER = { title: "Tagebuch", body: "Hast du heute Alkohol getrunken? Kurz eintragen.", url: "/#heute", tag: "diary" };
