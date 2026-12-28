// Inoffizielle Zepp/Huami-Cloud-API. Undokumentiert, kann jederzeit brechen.
const HOST = process.env.ZEPP_API_HOST || "https://api-mifit.huami.com";

export class TokenError extends Error {}

export async function zeppGet(path, params = {}, { host = HOST } = {}) {
  if (!process.env.ZEPP_APP_TOKEN) throw new TokenError("ZEPP_APP_TOKEN fehlt");
  const url = new URL(path, host);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, String(v));
  const res = await fetch(url, {
    headers: {
      apptoken: process.env.ZEPP_APP_TOKEN,
      appPlatform: "web",
      appname: "com.xiaomi.hm.health",
    },
  });
  if (res.status === 401 || res.status === 403) throw new TokenError(`HTTP ${res.status}`);
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
  const json = await res.json();
  if (json && json.code !== undefined && json.code !== 1 && !json.data) {
    const msg = String(json.message || json.code);
    if (/token|auth|login/i.test(msg)) throw new TokenError(msg);
    throw new Error(`${path}: ${msg}`);
  }
  return json;
}

// Workout-Liste, neueste zuerst. Blättert, bis bekannte Workouts erreicht sind.
export async function fetchSummaries(knownIds) {
  const out = [];
  const seen = new Set();
  let cursor = null;
  for (let page = 0; page < 60; page++) {
    const params = { limit: 100 };
    if (cursor) params.trackid = cursor;
    const json = await zeppGet("/v1/sport/run/history.json", params);
    const items = json?.data?.summary || [];
    const fresh = items.filter((i) => i?.trackid && !seen.has(String(i.trackid)));
    if (!fresh.length) break;
    for (const i of fresh) { seen.add(String(i.trackid)); out.push(i); }
    if (fresh.every((i) => knownIds.has(String(i.trackid)))) break;
    const next = Number(json?.data?.next);
    if (next === -1) break;
    if (items.length < 100 && !(next > 0)) break;
    cursor = next > 0 ? next : Math.min(...items.map((i) => Number(i.trackid)));
  }
  return out;
}

const num = (x) => { const v = Number(x); return Number.isFinite(v) && v > 0 ? v : null; };

export function normalize(i) {
  const end = num(i.end_time);
  const dur = num(i.run_time);
  const start = num(i.start_time) ?? (end && dur ? end - dur : null);
  const pace = num(i.avg_pace); // Sekunden pro Meter
  return {
    id: String(i.trackid),
    type: String(i.type ?? ""),
    start, end,
    durationSec: dur,
    distanceM: num(i.dis),
    kcal: num(i.calorie),
    avgHr: num(i.avg_heart_rate),
    maxHr: num(i.max_heart_rate),
    paceSecKm: pace ? pace * 1000 : null,
    steps: num(i.total_step),
    minHr: num(i.min_heart_rate),
    ascentM: num(i.altitude_ascend),
    descentM: num(i.altitude_descend),
    cadence: num(i.avg_frequency),
    strideCm: num(i.avg_stride_length),
    vo2max: num(i.VO2_max),
    // Zepp liefert den Trainingseffekt ×10 (38 = 3,8)
    te: num(i.te) ? (num(i.te) > 5 ? num(i.te) / 10 : num(i.te)) : null,
    anaerobicTe: num(i.anaerobic_te) ? (num(i.anaerobic_te) > 5 ? num(i.anaerobic_te) / 10 : num(i.anaerobic_te)) : null,
    source: i.source || "run.mifit.huami.com",
    raw: i,
  };
}

// Zeitreihen aus run/detail.json. Format je Eintrag "dt,wert", getrennt durch ";".
// dt = Sekunden seit dem vorherigen Eintrag, leer bedeutet 1.
// heart_rate: Wert delta-kodiert (erster absolut, danach Differenzen).
// speed: Wert absolut in m/s.
function parsePairs(str, deltaValue) {
  if (typeof str !== "string" || !str.includes(",")) return [];
  const out = [];
  let t = 0, v = 0;
  for (const part of str.split(";")) {
    if (!part) continue;
    const i = part.indexOf(",");
    if (i < 0) continue;
    const a = part.slice(0, i), b = part.slice(i + 1);
    const dt = a === "" ? 1 : Number(a);
    const dv = b === "" ? (deltaValue ? 0 : NaN) : Number(b);
    if (!Number.isFinite(dt)) continue;
    t += dt;
    if (deltaValue) v += Number.isFinite(dv) ? dv : 0;
    else if (Number.isFinite(dv)) v = dv;
    else continue;
    out.push([t, v]);
  }
  return out;
}

// Mittelwerte je 15-s-Fenster, zeitgewichtet
function bucket(points, lo, hi, size = 15) {
  const acc = {};
  for (let i = 0; i < points.length - 1; i++) {
    const [t, v] = points[i], dt = points[i + 1][0] - t;
    if (!(dt > 0 && dt <= 60) || v < lo || v > hi) continue;
    const k = Math.floor(t / size) * size;
    (acc[k] ||= [0, 0]); acc[k][0] += v * dt; acc[k][1] += dt;
  }
  return Object.keys(acc).map(Number).sort((x, y) => x - y).map((k) => [k, acc[k][0] / acc[k][1]]);
}

export function parseDetail(detail) {
  const d = detail?.data || {};
  // Puls
  const hr = parsePairs(d.heart_rate, true);
  const bins = {};
  let ok = 0;
  for (let i = 0; i < hr.length - 1; i++) {
    const [t, h] = hr[i], dt = hr[i + 1][0] - t;
    if (dt > 0 && dt <= 60 && h >= 30 && h <= 230) { const bin = Math.floor(h / 5) * 5; bins[bin] = (bins[bin] || 0) + dt; ok++; }
  }
  const hrSeries = ok >= 10 ? bucket(hr, 30, 230).map(([t, v]) => [t, Math.round(v)]) : null;
  // Geschwindigkeit (m/s)
  const sp = parsePairs(d.speed, false);
  const speedSeries = sp.length >= 10 ? bucket(sp, 0.3, 30).map(([t, v]) => [t, Math.round(v * 100) / 100]) : null;
  // Steigungsbereinigtes Tempo (equivPace, s/km absolut) -> m/s
  const gp = parsePairs(d.equivPace, false).filter(([, v]) => v >= 120 && v <= 1500).map(([t, v]) => [t, 1000 / v]);
  const gapSeries = gp.length >= 10 ? bucket(gp, 0.6, 9).map(([t, v]) => [t, Math.round(v * 100) / 100]) : null;
  // Kilometer-Splits: Index, Pace (s), [Ortskennung ausgelassen], Ø Puls, kumulierte Zeit, Kadenz
  const splits = [];
  if (typeof d.kilo_pace === "string") {
    for (const row of d.kilo_pace.split(";")) {
      const f = row.split(",");
      if (f.length < 6) continue;
      const km = Number(f[0]) + 1, pace = Number(f[1]), h = Number(f[4]), cum = Number(f[5]), cad = Number(f[13]);
      if (!(pace > 0)) continue;
      splits.push({ km, paceSec: pace, hr: h >= 30 && h <= 230 ? h : null, cumSec: cum > 0 ? cum : null, cadence: cad > 0 && cad < 260 ? cad : null });
    }
  }
  return { bins: ok >= 10 ? bins : null, hrSeries, speedSeries, gapSeries, splits: splits.length ? splits : null };
}

// ---------- Tageswerte (Schlaf, Ruhepuls, Schritte) ----------
// band_data.json kappt Antworten bei 500 Zeilen und verwirft dabei die NEUESTEN Tage.
// Deshalb in Fenstern abfragen.
const decode = (v) => {
  if (!v) return null;
  if (typeof v === "object") return v;
  try { return JSON.parse(Buffer.from(v, "base64").toString("utf8")); } catch { return null; }
};

export async function fetchBandSummary(fromDate, toDate, userId) {
  const params = { query_type: "summary", device_type: "android_phone", from_date: fromDate, to_date: toDate };
  if (userId) params.userid = userId;
  const json = await zeppGet("/v1/data/band_data.json", params);
  let data = json?.data;
  if (typeof data === "string") data = decode(data);
  return Array.isArray(data) ? data : [];
}

const STAGE = { 4: "light", 5: "deep", 7: "awake", 8: "rem" };
const int = (v) => { const n = parseInt(v, 10); return Number.isFinite(n) ? n : null; };

export function dayFromBandItem(item) {
  const date = String(item?.date_time || item?.date || "");
  const s = decode(item?.summary);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !s) return null;
  const slp = s.slp || {};
  const tot = { light: 0, deep: 0, awake: 0, rem: 0 };
  let staged = false;
  for (const st of Array.isArray(slp.stage) ? slp.stage : []) {
    const k = STAGE[int(st?.mode)], a = int(st?.start), b = int(st?.stop ?? st?.end);
    if (!k || a == null || b == null || b < a) continue;
    tot[k] += b - a + 1; staged = true;
  }
  if (!staged) {
    tot.deep = Math.max(0, int(slp.dp) || 0);
    tot.light = Math.max(0, int(slp.lt) || 0);
    tot.rem = Math.max(0, int(slp.dt) || 0);
    tot.awake = Math.max(0, int(slp.wk) || 0);
  }
  const asleep = tot.deep + tot.light + tot.rem;
  const rhr = int(slp.rhr);
  const score = int(slp.ss);
  const steps = int(s.stp?.ttl);
  const bed = int(slp.st), wake = int(slp.ed);
  const stages = (Array.isArray(slp.stage) ? slp.stage : [])
    .map((st) => [int(st?.mode), int(st?.start), int(st?.stop ?? st?.end)])
    .filter(([m, a, b]) => STAGE[m] && a != null && b != null && b >= a);
  const dist = int(s.stp?.dis), cal = int(s.stp?.cal);
  const day = {
    rhr: rhr >= 30 && rhr <= 110 ? rhr : null,
    sleepMin: asleep > 0 ? asleep : null,
    deepMin: asleep > 0 ? tot.deep : null,
    remMin: asleep > 0 ? tot.rem : null,
    awakeMin: asleep > 0 ? tot.awake : null,
    sleepScore: score > 0 && score <= 100 ? score : null,
    steps: steps > 0 ? steps : null,
    // Einschlaf- und Aufwachzeit (Unix-Sekunden), Phasen [Modus, Start, Ende] in Minuten
    bed: asleep > 0 && bed > 1e9 && wake > bed ? bed : null,
    wake: asleep > 0 && bed > 1e9 && wake > bed ? wake : null,
    stages: asleep > 0 && stages.length ? stages : null,
    walkM: dist > 0 ? dist : null,
    kcal: cal > 0 ? cal : null,
  };
  if (Object.values(day).every((v) => v == null)) return null;
  return { date, uid: item?.uid ? String(item.uid) : null, ...day };
}

// ---------- Tagespuls (band_data detail) ----------
// data_hr = Base64, ein Byte je Minute des Tages; 0, 254, 255 = kein Messwert.
export async function fetchBandDetail(fromDate, toDate, userId) {
  const params = { query_type: "detail", device_type: "android_phone", from_date: fromDate, to_date: toDate };
  if (userId) params.userid = userId;
  const json = await zeppGet("/v1/data/band_data.json", params);
  let data = json?.data;
  if (typeof data === "string") data = decode(data);
  return Array.isArray(data) ? data : [];
}

// Nur Tagesaggregate speichern: Stundenmittel, Minimum, Maximum, Minuten je 10-bpm-Band
export function hrDayFromDetail(item) {
  const date = String(item?.date_time || "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !item?.data_hr) return null;
  let buf;
  try { buf = Buffer.from(item.data_hr, "base64"); } catch { return null; }
  const sum = new Array(24).fill(0), cnt = new Array(24).fill(0), bins = {};
  let n = 0, min = 999, max = 0;
  for (let i = 0; i < Math.min(buf.length, 1440); i++) {
    const v = buf[i];
    if (v === 0 || v >= 254 || v < 30 || v > 230) continue;
    const hr = Math.floor(i / 60);
    sum[hr] += v; cnt[hr]++; n++;
    if (v < min) min = v; if (v > max) max = v;
    const b = Math.floor(v / 10) * 10; bins[b] = (bins[b] || 0) + 1;
  }
  if (n < 60) return null;
  return { date, h: sum.map((s, i) => (cnt[i] >= 10 ? Math.round(s / cnt[i]) : null)), min, max, n, bins };
}

// ---------- Gesundheits-Events (Readiness/HRV/Hauttemperatur, Stress, SpO2, PAI) ----------
// /users/{id}/events — regionaler Host, daher werden mehrere Hosts probiert.
export const EVENT_HOSTS = [
  process.env.ZEPP_EVENTS_HOST,
  "https://api-mifit-de2.huami.com",
  "https://api-mifit.huami.com",
  "https://api-mifit-de2.zepp.com",
  "https://api-mifit.zepp.com",
].filter(Boolean);
export const TZ = process.env.ZEPP_TZ || "Europe/Berlin";
const dayFmt = new Intl.DateTimeFormat("sv-SE", { timeZone: TZ });
const hourFmt = new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hour: "2-digit", hourCycle: "h23" });
const toMs = (t) => { const v = Number(t); return !Number.isFinite(v) || v <= 0 ? null : v < 1e12 ? v * 1000 : v; };
export const localDay = (ms) => dayFmt.format(new Date(ms));
export const localHour = (ms) => parseInt(hourFmt.format(new Date(ms)), 10);

export async function fetchEvents(host, userId, eventType, fromMs, toMs, extra = {}) {
  const json = await zeppGet(`/users/${userId}/events`, { eventType, from: fromMs, to: toMs, timeZone: TZ, limit: 1000, ...extra }, { host });
  const items = json?.items ?? json?.data?.items ?? json?.data;
  return Array.isArray(items) ? items : [];
}

const parseJ = (v) => { if (v == null) return null; if (typeof v === "object") return v; try { return JSON.parse(v); } catch { return null; } };
const nnum = (v) => { if (v == null || v === "") return null; const x = Number(v); return Number.isFinite(x) ? x : null; };
const pick = (o, keys) => { for (const k of keys) if (o?.[k] != null && o[k] !== "") return o[k]; return null; };
const itemDay = (it) => { const ms = toMs(pick(it, ["timestamp", "time", "eventTime"])); return ms ? localDay(ms) : (/^\d{4}-\d{2}-\d{2}$/.test(it?.date || "") ? it.date : null); };

// Liefert { [Datum]: { Feld: Wert } } je Event-Art
export function parseEvents(type, items) {
  const out = {};
  const put = (d, o) => { if (!d) return; out[d] = { ...(out[d] || {}), ...o }; };
  const putMissing = (d, o) => { if (!d) return; const cur = out[d] || {}; for (const [k, v] of Object.entries(o)) if (v != null && cur[k] == null) cur[k] = v; out[d] = cur; };
  for (const it of items || []) {
    if (!it || typeof it !== "object") continue;
    const sub = String(pick(it, ["subtype", "subType", "sub_type"]) || "").toLowerCase();
    if (type === "readiness") {
      // Uhren liefern die Werte teils nur im Untertyp watch_score_data, teils in einem verschachtelten Feld.
      // Alle Untertypen lesen; ein Wert überschreibt nur, was an dem Tag noch fehlt (siehe putMissing).
      const src = { ...(parseJ(it.data) || {}), ...(parseJ(it.extra) || {}), ...it };
      const hrv = nnum(pick(src, ["sleepHRV", "sleepHrv", "sleep_hrv", "hrv", "hrvValue", "avgHrv", "nightHrv"]));
      const rhr = nnum(pick(src, ["sleepRHR", "sleepRhr", "sleep_rhr"])), rd = nnum(pick(src, ["rdnsScore", "readinessScore"]));
      const tc = nnum(pick(src, ["skinTempCalibrated", "skinTemp"]));
      putMissing(itemDay(it), {
        hrv: hrv > 0 && hrv < 300 ? hrv : null,
        hrvBase: nnum(pick(src, ["hrvBaseline", "hrv_baseline"])),
        rhrSleep: rhr > 25 && rhr < 120 ? rhr : null,
        readiness: rd >= 0 && rd <= 100 ? rd : null,
        tempDelta: tc != null && Math.abs(tc) < 500 ? Math.round(tc) / 100 : null, // Hundertstel °C -> °C
        mentScore: nnum(src.mentScore), phyScore: nnum(src.phyScore),
      });
    } else if (type === "all_day_stress") {
      const pts = (parseJ(it.data) || []).map((p) => [toMs(p?.time), nnum(p?.value)]).filter(([t, v]) => t && v > 0 && v <= 100);
      const byDay = {};
      for (const [t, v] of pts) (byDay[localDay(t)] ||= []).push([localHour(t), v]);
      for (const [d, arr] of Object.entries(byDay)) {
        const vals = arr.map((x) => x[1]), eve = arr.filter(([h]) => h >= 18).map((x) => x[1]);
        const avg = (a) => (a.length ? Math.round(a.reduce((s, x) => s + x, 0) / a.length) : null);
        put(d, { stressAvg: avg(vals), stressMax: Math.max(...vals), stressEve: eve.length >= 3 ? avg(eve) : null, stressHigh: vals.filter((v) => v >= 60).length, stressN: vals.length });
      }
      if (!pts.length) put(itemDay(it), { stressMin: nnum(it.minStress), stressMax: nnum(it.maxStress) });
    } else if (type === "blood_oxygen") {
      // Je nach Uhr steht der Wert in extra, data oder direkt im Eintrag und heißt unterschiedlich
      const dt = parseJ(it.data);
      const src = { ...(dt && !Array.isArray(dt) ? dt : {}), ...(parseJ(it.extra) || {}), ...it };
      const SPO2_KEYS = ["spo2", "avgSpo2", "spo2Avg", "avg_spo2", "spo2_avg", "meanSpo2", "sleepSpo2", "sleep_spo2", "bloodOxygen"];
      if (sub === "odi") put(itemDay(it), { odi: nnum(it.odi ?? src.odi), spo2Score: nnum(it.score) });
      else if (sub !== "osa_event" && pick(src, SPO2_KEYS) != null) {
        const v = nnum(pick(src, SPO2_KEYS));
        if (v >= 70 && v <= 100) { const d = itemDay(it); const prev = out[d]?._spo2 || []; put(d, { _spo2: [...prev, v] }); }
      }
    } else if (type === "PaiHealthInfo") {
      put(itemDay(it), { pai: nnum(pick(it, ["dailyPai", "daily_pai"])), paiTotal: nnum(pick(it, ["totalPai", "total_pai"])) });
    }
  }
  for (const v of Object.values(out)) if (v._spo2) { const a = v._spo2.sort((x, y) => x - y); v.spo2 = a[Math.floor(a.length / 2)]; delete v._spo2; }
  for (const v of Object.values(out)) for (const k of Object.keys(v)) if (v[k] == null) delete v[k];
  return out;
}
