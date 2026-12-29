import { getStore } from "@netlify/blobs";

// Speicher der App. Netlify Blobs liefert normalerweise bis zu 60 s nach dem Schreiben noch alte Werte.
// "strong" liest immer den aktuellen Stand, wichtig direkt nach einem Sync und bei Lesen-Ändern-Schreiben (Tagebuch).
// Fehlt die Unterstützung in der Umgebung, wird normal gelesen statt abzubrechen.
export function openStore(name = "zepp") {
  const strong = getStore({ name, consistency: "strong" }), normal = getStore(name);
  const call = (method) => async (...args) => {
    try { return await strong[method](...args); }
    catch (e) { if (e?.name !== "BlobsConsistencyError") throw e; return normal[method](...args); }
  };
  return Object.fromEntries(["get", "getMetadata", "getWithMetadata", "setJSON", "delete"].map((m) => [m, call(m)]));
}
