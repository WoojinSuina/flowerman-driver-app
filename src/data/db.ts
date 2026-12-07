/**
 * Everything is saved on the phone first (IndexedDB), so a dead zone never loses an invoice.
 * The outbox holds what still has to reach the office; sync.ts empties it when there's signal.
 */
import Dexie, { type Table } from "dexie";
import type { Invoice, MoneyCount, RouteBundle, Visit } from "../domain/types";
import type { PrinterChoice } from "../print/printer";

/** fromOffice: the office handed out this range, so no other phone has it. */
export interface NumberBlock { start: number; end: number; next: number; fromOffice?: boolean }

export interface Settings {
  k: "main";
  deviceId: string;
  driver: string;
  printer: PrinterChoice | null;
  block: NumberBlock | null;
  serverUrl: string;
  /** Phone code from the office (Phones page). Sent with every request. */
  phoneKey: string;
}

export interface OutboxItem {
  seq?: number;
  kind: "invoice" | "count";
  key: string;
  body: unknown;
  createdAt: string;
  tries: number;
  lastError?: string;
}

class DriverDB extends Dexie {
  bundles!: Table<RouteBundle, string>;
  visits!: Table<Visit, string>;
  invoices!: Table<Invoice, string>;
  counts!: Table<MoneyCount, string>;
  outbox!: Table<OutboxItem, number>;
  settings!: Table<Settings, string>;
  constructor(name = "flowerman-driver") {
    super(name);
    this.version(1).stores({
      bundles: "id, date",
      visits: "key, bundleId",
      invoices: "key, bundleId, no",
      counts: "bundleId",
      outbox: "++seq, kind, key",
      settings: "k",
    });
  }
}

export let db = new DriverDB();
/** Tests use a fresh database each time. */
export const useDB = (name: string) => (db = new DriverDB(name));

const rid = () =>
  (globalThis.crypto?.randomUUID?.() ?? Math.random().toString(36).slice(2) + Date.now().toString(36)).slice(0, 8);

export async function getSettings(): Promise<Settings> {
  const s = await db.settings.get("main");
  if (s) return { ...s, phoneKey: s.phoneKey ?? "" };
  const fresh: Settings = { k: "main", deviceId: "phone-" + rid(), driver: "", printer: null, block: null, serverUrl: "", phoneKey: "" };
  await db.settings.put(fresh);
  return fresh;
}

export async function saveSettings(patch: Partial<Omit<Settings, "k">>) {
  const s = await getSettings();
  await db.settings.put({ ...s, ...patch });
}

/**
 * Old paper invoices use 6-digit numbers (e.g. 126197). App invoices are 7 digits from 1000001,
 * so the two can never be mixed up. Each phone gets its own block inside this range.
 */
export const FIRST_APP_INVOICE = 1_000_001;
export const DEFAULT_BLOCK: NumberBlock = { start: FIRST_APP_INVOICE, end: FIRST_APP_INVOICE + 4998, next: FIRST_APP_INVOICE };

export class OutOfNumbers extends Error {}

/** Takes the next invoice number from this phone's block. Never reuses a number. */
export async function nextInvoiceNo(): Promise<string> {
  return db.transaction("rw", db.settings, async () => {
    const s = await getSettings();
    const b = s.block;
    if (!b || b.next > b.end) throw new OutOfNumbers("This phone has no invoice numbers left. Ask the office for a new block.");
    await db.settings.put({ ...s, block: { ...b, next: b.next + 1 } });
    return String(b.next);
  });
}

export const numbersLeft = (b: NumberBlock | null) => (b ? Math.max(0, b.end - b.next + 1) : 0);

/** Saves invoices and queues them for the office in one step, so neither can happen without the other. */
export async function saveInvoices(invoices: Invoice[], visit: Visit) {
  const now = new Date().toISOString();
  await db.transaction("rw", db.invoices, db.visits, db.outbox, async () => {
    await db.invoices.bulkPut(invoices);
    await db.visits.put(visit);
    if (visit.bundleId.endsWith(":sample")) return; // practice: never sent to the office
    await db.outbox.bulkAdd(invoices.map((inv) => ({ kind: "invoice" as const, key: inv.key + "@v" + inv.version, body: inv, createdAt: now, tries: 0 })));
  });
}

export async function saveCount(count: MoneyCount) {
  const now = new Date().toISOString();
  await db.transaction("rw", db.counts, db.outbox, async () => {
    await db.counts.put(count);
    if (count.bundleId.endsWith(":sample")) return;
    await db.outbox.add({ kind: "count", key: count.bundleId + "@v" + count.versions.length, body: count, createdAt: now, tries: 0 });
  });
}

/** Removes the practice route and everything done on it. Real routes are untouched. */
export async function clearPractice() {
  await db.transaction("rw", db.bundles, db.visits, db.invoices, db.counts, async () => {
    const ids = (await db.bundles.toArray()).filter((b) => b.sample).map((b) => b.id);
    for (const id of ids) {
      await db.visits.where("bundleId").equals(id).delete();
      await db.invoices.where("bundleId").equals(id).delete();
      await db.counts.delete(id);
      await db.bundles.delete(id);
    }
  });
}
