import "fake-indexeddb/auto";
import { describe, it, expect, beforeEach } from "vitest";
import { useDB, db, saveSettings, nextInvoiceNo, saveInvoices, OutOfNumbers, getSettings } from "../src/data/db";
import { syncNow } from "../src/data/sync";
import { sampleBundle } from "../src/domain/sample";
import { freshVisit, makeInvoices } from "../src/domain/invoice";

let n = 0;
beforeEach(() => { useDB("t" + n++); });

describe("invoice numbers", () => {
  it("hands out each number once and stops at the end of the block", async () => {
    await saveSettings({ block: { start: 126200, end: 126201, next: 126200 } });
    expect(await nextInvoiceNo()).toBe("126200");
    expect(await nextInvoiceNo()).toBe("126201");
    await expect(nextInvoiceNo()).rejects.toBeInstanceOf(OutOfNumbers);
  });
});

describe("offline saving and sync", () => {
  const B = { ...sampleBundle("2026-12-07"), id: "Irving:2026-12-07", sample: false };
  const save = async () => {
    const v = { ...freshVisit(B.id, B.stops[0]), payment: { method: "cash" as const, paid: 1, note: "x" }, status: "done" as const };
    const invs = makeInvoices({ bundle: B, stop: B.stops[0], visit: v, driver: "", deviceId: "p", now: "t", invoiceNo: "1", existing: {} });
    await saveInvoices(invs, { ...v, invoiceKeys: invs.map((i) => i.key) });
  };

  it("never queues practice invoices for the office", async () => {
    const P = sampleBundle("2026-12-07");
    const v = { ...freshVisit(P.id, P.stops[0]), payment: { method: "cash" as const, paid: 1, note: "x" }, status: "done" as const };
    const invs = makeInvoices({ bundle: P, stop: P.stops[0], visit: v, driver: "", deviceId: "p", now: "t", invoiceNo: "P001", existing: {} });
    await saveInvoices(invs, v);
    expect(await db.outbox.count()).toBe(0);
    expect(await db.invoices.count()).toBe(1);
  });

  it("keeps invoices queued while there is no office connection", async () => {
    await save();
    const st = await syncNow(async () => { throw new Error("offline"); });
    expect(st.waiting).toBe(1);
    expect(await db.invoices.count()).toBe(1);
  });

  it("keeps them queued when the network fails, and sends them when it's back", async () => {
    await saveSettings({ serverUrl: "https://office.example" });
    await save();
    let st = await syncNow(async () => { throw new Error("no signal"); });
    expect(st.waiting).toBe(1);
    expect((await db.outbox.toArray())[0].tries).toBe(1);
    let sent: any = null;
    st = await syncNow((async (_url: string, init: any) => {
      sent = JSON.parse(init.body);
      return new Response(JSON.stringify({ accepted: sent.items.map((i: any) => i.key) }), { status: 200 });
    }) as any);
    expect(st.waiting).toBe(0);
    expect(sent.deviceId).toBe((await getSettings()).deviceId);
    expect(sent.items[0].body.lines.length).toBeGreaterThan(0);
  });
});
