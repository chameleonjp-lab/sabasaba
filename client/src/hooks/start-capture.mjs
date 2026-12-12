import { createStartBackup } from "./start-backup.mjs";
import { makeStartHandoff } from "./start-handoff.mjs";

// Save before loading the shared collector. This captures only the existing
// legacy start route: do not set batchMode or change ranking/API enrollment.
export function createSabasabaLegacyStartCapture({ host = globalThis, slug } = {}) {
  const inactive = { enabled: false, recordStart: () => false, dispose: () => {} };
  if (!["sabasaba_normal", "sabasaba_endless"].includes(slug) || !(host.location?.origin === "https://chameleonjp-lab.github.io" || host.location?.origin === "https://chameleonjp.com")
      || !["/sabasaba/", "/sabasaba/index.html"].includes(host.location?.pathname)
      || typeof host.crypto?.randomUUID !== "function") return inactive;
  // The storage getter itself can throw. Retain the same start in the
  // IndexedDB fallback (or in memory while both stores are unavailable).
  const storage = {
    get length() { return host.localStorage.length; },
    key: i => host.localStorage.key(i),
    getItem: key => host.localStorage.getItem(key),
    setItem: (key, raw) => host.localStorage.setItem(key, raw),
    removeItem: key => host.localStorage.removeItem(key),
  };
  const client = makeStartHandoff({
    slug, host, storage, enabled: true, backup: createStartBackup(host, slug),
    newId: () => host.crypto.randomUUID(), now: () => Date.now(),
    load(attempt) {
      const path = host.location.origin + "/chameleonjp_lab/play-start.js";
      return import(/* @vite-ignore */ (attempt ? path + "?sabasaba-resume=" + attempt : path));
    },
  });
  const incoming = () => { void client.resume(); };
  const visible = () => { if (host.document?.visibilityState === "visible") incoming(); };
  host.addEventListener("online", incoming);
  host.addEventListener("pageshow", incoming);
  host.document?.addEventListener("visibilitychange", visible);
  incoming();
  return {
    enabled: true,
    recordStart() {
      if (!client.recordStart()) host.dispatchEvent(new host.CustomEvent("lab-play-count-warning", { detail: { code: "sabasaba_start_save_failed" } }));
    },
    dispose() {
      client.dispose();
      host.removeEventListener("online", incoming);
      host.removeEventListener("pageshow", incoming);
      host.document?.removeEventListener("visibilitychange", visible);
    },
  };
}
