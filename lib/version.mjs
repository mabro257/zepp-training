// Stand der gespeicherten Daten aus den ETags der Blobs, ohne sie zu lesen.
// Schickt die App denselben Stand (Header x-have), antwortet der Server nur "unverändert".
export async function blobVersion(store, keys) {
  const metas = await Promise.all(keys.map((k) => store.getMetadata(k).catch(() => null)));
  return metas.map((m) => (m?.etag || "-").replace(/"/g, "")).join(".");
}
