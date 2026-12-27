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
import { db, getSettings, numbersLeft, saveSettings, type Settings } from "./db";
import type { RouteBundle } from "../domain/types";

const base = (s: Settings) => s.serverUrl.trim().replace(/\/$/, "");

/** Calls the office server with this phone's code. Throws a message a driver can understand. */
export async function officeApi<T>(s: Settings, path: string, body?: unknown, fetcher: typeof fetch = fetch): Promise<T> {
  if (!s.serverUrl) throw new Error("The office address isn't set up yet (Settings).");
  let res: Response;
  try {
    res = await fetcher(base(s) + path, {
      method: body === undefined ? "GET" : "POST",
      headers: { "x-fm-key": s.phoneKey, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new Error("Can't reach the office. Check the phone has signal and the address is right.");
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as { error?: string }).error ?? "The office answered " + res.status);
  return data as T;
}

/** Checks the address and phone code, then gets this phone's own range of invoice numbers if it has none. */
export async function connectOffice(fetcher: typeof fetch = fetch) {
  const s = await getSettings();
  await officeApi(s, "/api/ping", undefined, fetcher);
  await ensureNumbers(fetcher);
}

/** A fresh range from the office when this phone has none from it, or fewer than 200 left. */
export async function ensureNumbers(fetcher: typeof fetch = fetch) {
  const s = await getSettings();
  if (s.block?.fromOffice && numbersLeft(s.block) >= 200) return;
  const r = await officeApi<{ start: number; end: number }>(s, "/api/number-block", { deviceId: s.deviceId, driver: s.driver }, fetcher);
  await saveSettings({ block: { start: r.start, end: r.end, next: r.start, fromOffice: true } });
}

export type RouteChoice = { id: string; name: string; stops: number };
export async function listRoutes(fetcher: typeof fetch = fetch) {
  const s = await getSettings();
  // Only routes the office scheduled for today.
  const d = new Date(), p = (n: number) => String(n).padStart(2, "0");
  const today = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  return officeApi<RouteChoice[]>(s, "/api/routes?device=" + encodeURIComponent(s.deviceId) + "&date=" + today, undefined, fetcher);
}

export async function fetchBundle(routeId: string, date: string, fetcher: typeof fetch = fetch) {
  const s = await getSettings();
  await ensureNumbers(fetcher);
  return officeApi<RouteBundle>(s, `/api/route-bundle?route=${encodeURIComponent(routeId)}&date=${date}&device=${encodeURIComponent(s.deviceId)}`, undefined, fetcher);
}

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
      const res = await fetcher(base(s) + "/api/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-fm-key": s.phoneKey },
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
