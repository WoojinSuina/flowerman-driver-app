/**
 * Sends saved invoices and money counts to the office when the phone has signal.
 *
 * Office server contract (to be built with the office system):
 *   POST {serverUrl}/api/sync   body: { deviceId, driver, items: OutboxItem[] }
 *   -> 200 { accepted: string[] }  (outbox keys the server stored; safe to send twice)
 *   GET  {serverUrl}/api/route-bundle?route=Irving&date=2026-12-07 -> RouteBundle
 *   POST {serverUrl}/api/number-block { deviceId } -> { start, end }
 * Every item carries a version, so sending the same item twice is harmless.
 */
import { db, getSettings } from "./db";

export type SyncState = { waiting: number; lastOk: string | null; lastError: string | null; configured: boolean };

let running = false;
let state: SyncState = { waiting: 0, lastOk: null, lastError: null, configured: false };
const subs = new Set<(s: SyncState) => void>();
const emit = (patch: Partial<SyncState>) => { state = { ...state, ...patch }; subs.forEach((f) => f(state)); };
export const onSync = (f: (s: SyncState) => void) => { subs.add(f); f(state); return () => void subs.delete(f); };

export async function refreshWaiting() {
  const s = await getSettings();
  emit({ waiting: await db.outbox.count(), configured: !!s.serverUrl });
}

export async function syncNow(fetcher: typeof fetch = fetch): Promise<SyncState> {
  if (running) return state;
  running = true;
  try {
    const s = await getSettings();
    const items = await db.outbox.orderBy("seq").limit(50).toArray();
    emit({ waiting: await db.outbox.count(), configured: !!s.serverUrl });
    if (!s.serverUrl || items.length === 0) return state;
    if (typeof navigator !== "undefined" && navigator.onLine === false) return state;
    try {
      const res = await fetcher(s.serverUrl.replace(/\/$/, "") + "/api/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ deviceId: s.deviceId, driver: s.driver, items }),
      });
      if (!res.ok) throw new Error("Office server answered " + res.status);
      const { accepted } = (await res.json()) as { accepted: string[] };
      const ok = new Set(accepted);
      await db.outbox.bulkDelete(items.filter((i) => ok.has(i.key)).map((i) => i.seq!));
      emit({ lastOk: new Date().toISOString(), lastError: null, waiting: await db.outbox.count() });
      if (ok.size === items.length && state.waiting > 0) { running = false; return syncNow(fetcher); }
    } catch (e) {
      await db.outbox.bulkPut(items.map((i) => ({ ...i, tries: i.tries + 1, lastError: String(e) })));
      emit({ lastError: e instanceof Error ? e.message : String(e) });
    }
    return state;
  } finally {
    running = false;
  }
}

/** Try every minute, and right away when signal comes back. */
export function startAutoSync() {
  const tick = () => void syncNow();
  window.addEventListener("online", tick);
  const id = setInterval(tick, 60_000);
  tick();
  return () => { window.removeEventListener("online", tick); clearInterval(id); };
}
