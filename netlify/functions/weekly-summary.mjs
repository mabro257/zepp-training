import { openStore } from "../../lib/store.mjs";
import { sendAll } from "../../lib/push.mjs";
import { weeklySummary } from "../../lib/weekly.mjs";

// Wochenrückblick sonntags um 19 Uhr deutscher Zeit.
// Cron läuft in UTC: 17 Uhr (Sommerzeit) und 18 Uhr (Winterzeit), nur der Lauf mit 19 Uhr Berlin sendet.
const TZ = process.env.ZEPP_TZ || "Europe/Berlin";
const localDate = (sec) => new Intl.DateTimeFormat("sv-SE", { timeZone: TZ }).format(new Date(sec * 1000));

export default async () => {
  const now = new Date();
  const hour = parseInt(new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hour: "2-digit", hourCycle: "h23" }).format(now), 10);
  if (hour !== 19) return;
  const store = openStore();
  const [days, workouts, diary, checkins] = await Promise.all(["days", "workouts", "diary", "checkins"].map(async (k) => (await store.get(k, { type: "json" })) || {}));
  const today = localDate(now.getTime() / 1000);
  const r = await sendAll(weeklySummary({ days, workouts, diary, checkins }, today, localDate));
  console.log(JSON.stringify({ today, ...r }));
};

export const config = { schedule: "0 17,18 * * 0" };
