import { openStore } from "../../lib/store.mjs";
import { sendAll, REMINDER } from "../../lib/push.mjs";

// Erinnerung um 21 Uhr deutscher Zeit, wenn für heute noch nichts im Tagebuch steht.
// Cron läuft in UTC: 19 Uhr (Sommerzeit) und 20 Uhr (Winterzeit), nur der Lauf mit 21 Uhr Berlin sendet.
const TZ = process.env.ZEPP_TZ || "Europe/Berlin";

export default async () => {
  const now = new Date();
  const hour = parseInt(new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hour: "2-digit", hourCycle: "h23" }).format(now), 10);
  if (hour !== 21) return;
  const today = new Intl.DateTimeFormat("sv-SE", { timeZone: TZ }).format(now);
  const diary = (await openStore().get("diary", { type: "json" })) || {};
  if (diary[today]) { console.log(JSON.stringify({ today, skipped: "eingetragen" })); return; }
  console.log(JSON.stringify({ today, ...(await sendAll(REMINDER)) }));
};

export const config = { schedule: "0 19,20 * * *" };
