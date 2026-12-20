// Wochenrückblick für die Push-Nachricht am Sonntagabend: letzte 7 Tage gegen die 7 Tage davor.
import { addDays } from "./infection.mjs";

const mean = (a) => { a = a.filter((v) => v != null && isFinite(v)); return a.length ? a.reduce((s, x) => s + x, 0) / a.length : null; };
const nf = (v, d = 0) => (Math.round(v * 10 ** d) / 10 ** d).toLocaleString("de-DE", { minimumFractionDigits: d, maximumFractionDigits: d });
const sg = (v, d = 0) => { const r = Math.round(v * 10 ** d) / 10 ** d; return (r > 0 ? "+" : r < 0 ? "−" : "±") + nf(Math.abs(r), d); };
const hm = (min) => { const m = Math.round(min); return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")} h`; };

// localDate(sec) liefert das Datum einer Einheit in deutscher Zeit
export function weeklySummary({ days = {}, workouts = {}, diary = {}, checkins = {} }, today, localDate) {
  const wk = Array.from({ length: 7 }, (_, i) => addDays(today, -6 + i)), prev = wk.map((d) => addDays(d, -7));
  const avg = (dates, k) => mean(dates.map((d) => days[d]?.[k]));
  const lines = [];
  const s = avg(wk, "sleepMin"), sp = avg(prev, "sleepMin");
  if (s != null) lines.push(`Schlaf Ø ${hm(s)}${sp != null ? ` (Vorwoche ${hm(sp)})` : ""}`);
  const r = avg(wk, "rhr"), rp = avg(prev, "rhr");
  if (r != null) lines.push(`Ruhepuls Ø ${nf(r)} bpm${rp != null ? ` (${sg(r - rp)})` : ""}`);
  const ws = Object.values(workouts).filter((w) => w.start && w.durationSec && wk.includes(localDate(w.start)));
  lines.push(ws.length ? `Training ${ws.length}×, ${hm(ws.reduce((a, w) => a + w.durationSec, 0) / 60)}` : "Kein Training");
  const di = wk.filter((d) => diary[d]?.alc != null);
  if (di.length) lines.push(`Alkohol an ${di.filter((d) => diary[d].alc > 0).length} von ${di.length} eingetragenen Tagen`);
  const sick = wk.filter((d) => checkins.day?.[d]?.value === 2).length;
  if (sick) lines.push(`${sick} Tag${sick > 1 ? "e" : ""} krank`);
  return { title: "Deine Woche", body: lines.join(" · "), url: "/#erkenntnisse", tag: "weekly" };
}
