// Stand der gespeicherten Daten aus den ETags der Blobs.
// Schickt die App denselben Stand (Header x-have), antwortet der Server nur "unverändert".
// FORMAT erhöhen, wenn alle Geräte ihren Zwischenspeicher einmal neu laden sollen.
const FORMAT = "2";
const join = (etags) => [FORMAT, ...etags.map((e) => (e || "-").replace(/"/g, ""))].join(".");

// Nur den Stand abfragen, ohne die Daten zu lesen
export async function blobVersion(store, keys) {
  return join(await Promise.all(keys.map((k) => store.getMetadata(k).then((m) => m?.etag, () => null))));
}

// Daten und Stand aus demselben Lesevorgang. Getrennt gelesen könnte ein neuer Stand an alten Werten hängen,
// dann hielte die App die alten Werte bis zum nächsten Sync für aktuell.
export async function readVersioned(store, keys) {
  const res = await Promise.all(keys.map((k) => store.getWithMetadata(k, { type: "json" })));
  return { version: join(res.map((r) => r?.etag)), values: Object.fromEntries(keys.map((k, i) => [k, res[i]?.data ?? null])) };
}
