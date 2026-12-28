import { runSync } from "../../lib/sync.mjs";
import { localHour } from "../../lib/zepp.mjs";

// Täglich um 8 und 10 Uhr deutscher Zeit. Der zweite Lauf überschreibt eine Nacht, die um 8 Uhr noch unvollständig war.
// Cron läuft in UTC: 6 und 8 Uhr (Sommerzeit), 7 und 9 Uhr (Winterzeit). Läufe zu anderen deutschen Uhrzeiten enden sofort.
const HOURS = [8, 10];

export default async () => {
  if (!HOURS.includes(localHour(Date.now()))) return;
  const meta = await runSync();
  console.log(JSON.stringify(meta));
};

export const config = { schedule: "0 6,7,8,9 * * *" };
