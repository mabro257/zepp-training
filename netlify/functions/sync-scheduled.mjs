import { runSync } from "../../lib/sync.mjs";

export default async () => {
  const meta = await runSync();
  console.log(JSON.stringify(meta));
};

// 06:00 UTC = 07:00/08:00 Uhr deutscher Zeit, damit die Nacht vollständig ist
export const config = { schedule: "0 6 * * *" };
