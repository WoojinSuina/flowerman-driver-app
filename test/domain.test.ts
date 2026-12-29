import { describe, it, expect } from "vitest";
import { sampleBundle } from "../src/domain/sample";
import { freshVisit, stopMath, makeInvoices, paymentNeedsNote, paymentOk, expectedMoney, countedCash, maxReturn } from "../src/domain/invoice";
import { parseMoney, money } from "../src/domain/money";
import type { Visit } from "../src/domain/types";

const B = sampleBundle("2026-12-07");
const stop = (n: number) => B.stops.find((s) => s.store.num === n)!;
const ctx = (n: number, v: Visit, existing = {}) => ({ bundle: B, stop: stop(n), visit: v, driver: "Dad", deviceId: "p1", now: "2026-12-07T15:00:00Z", invoiceNo: "126201", existing });

describe("money", () => {
  it("parses and formats cents", () => {
    expect(parseMoney("47.56")).toBe(4756);
    expect(parseMoney("$1,000.5")).toBe(100050);
    expect(parseMoney("12")).toBe(1200);
    expect(parseMoney("abc")).toBeNull();
    expect(parseMoney("1.234")).toBeNull();
    expect(money(4756)).toBe("$47.56");
    expect(money(123456)).toBe("$1,234.56");
  });
});

describe("Store #10 TEXACO real invoice", () => {
  it("matches the paper invoice: received $114.65, credit $67.09, due $47.56", () => {
    const v = { ...freshVisit(B.id, stop(10)), returned: { rose: 6, bear: 2, large: 1, plus: 1, two: 1, dz: 0 } };
    const m = stopMath(B.products, stop(10), v);
    expect(m.received).toBe(11465);
    expect(m.credit).toBe(6709);
    expect(m.due).toBe(4756);
  });
});

describe("cash store", () => {
  it("makes one invoice with every line kept", () => {
    const v: Visit = { ...freshVisit(B.id, stop(10)), returned: { rose: 1 }, payment: { method: "cash", paid: 0, note: "" } };
    const m = stopMath(B.products, stop(10), v);
    v.payment!.paid = m.due;
    const [inv, ...rest] = makeInvoices(ctx(10, v));
    expect(rest).toHaveLength(0);
    expect(inv.kind).toBe("cash");
    expect(inv.no).toBe("126201");
    expect(inv.totals.due).toBe(m.due);
    expect(inv.lines.find((l) => l.productId === "rose")).toMatchObject({ delivered: 6, returned: 1, price: 279, retail: 399 });
  });
  it("uses the store's own price", () => {
    const m = stopMath(B.products, stop(14), freshVisit(B.id, stop(14)));
    expect(m.received).toBe(8 * 299 + 2 * 1399 + 2 * 1189 + 2 * 629 + 2 * 419);
  });
});

describe("consignment store", () => {
  it("charges only for last week's flowers that sold, never this week's", () => {
    const s = stop(22);
    const v = { ...freshVisit(B.id, s), returned: { rose: 4, bear: 1 } };
    const m = stopMath(B.products, s, v);
    // last week: rose 10, bear 3 (store price 14.49), large 2, plus 2, two 3, dz 1
    expect(m.sold).toBe(6 * 279 + 2 * 1449 + 2 * 1189 + 2 * 629 + 3 * 419 + 1 * 1959);
    expect(m.due).toBe(m.sold);
    expect(m.lastValue - m.returnedValue).toBe(m.sold);
    expect(maxReturn(s, "rose")).toBe(10);
  });
  it("prints last week's invoice settled and today's delivery invoice", () => {
    const s = stop(22);
    const v: Visit = { ...freshVisit(B.id, s), returned: { rose: 4 }, payment: { method: "check", paid: 1, note: "" } };
    const invs = makeInvoices(ctx(22, v));
    expect(invs.map((i) => i.kind)).toEqual(["consign-settle", "consign-drop"]);
    expect(invs[0].no).toBe(s.lastDrop!.invoiceNo);
    expect(invs[0].deliveryDate).toBe("2026-11-30");
    expect(invs[1].no).toBe("126201");
    expect(invs[1].payment).toBeNull();
    expect(invs[1].totals.due).toBe(0);
    expect(invs[0].lines.find((l) => l.productId === "rose")).toMatchObject({ lastDelivered: 10, returned: 4, sold: 6 });
  });
});

describe("nail salon", () => {
  it("petals only, no returns, pays now", () => {
    const s = stop(90);
    const v = { ...freshVisit(B.id, s), returned: { petal: 2 } };
    const m = stopMath(B.products, s, v);
    expect(m.due).toBe(4500);
    const [inv] = makeInvoices(ctx(90, { ...v, payment: { method: "cash", paid: 4500, note: "" } }));
    expect(inv.kind).toBe("salon");
    expect(inv.lines).toHaveLength(1);
    expect(inv.lines[0].returned).toBe(0);
  });
});

describe("payment rules", () => {
  it("full payment needs no note; any change does", () => {
    expect(paymentNeedsNote({ method: "cash", paid: 4756, note: "" }, 4756)).toBe(false);
    expect(paymentNeedsNote({ method: "cash", paid: 3000, note: "" }, 4756)).toBe(true);
    expect(paymentNeedsNote({ method: "none", paid: 0, note: "" }, 4756)).toBe(true);
    expect(paymentOk({ method: "none", paid: 0, note: "Owner not in" }, 4756)).toBe(true);
    expect(paymentNeedsNote({ method: "none", paid: 0, note: "" }, 0)).toBe(false);
  });
});

describe("corrections", () => {
  it("keep the same number, bump the version and keep the old version in history", () => {
    const v: Visit = { ...freshVisit(B.id, stop(10)), returned: { rose: 1 }, payment: { method: "cash", paid: 0, note: "" } };
    const [first] = makeInvoices(ctx(10, v));
    const v2: Visit = { ...v, returned: { rose: 2 }, fixing: "Wrong number of roses returned" };
    const [fixed] = makeInvoices(ctx(10, v2, { [first.key]: first }));
    expect(fixed.no).toBe(first.no);
    expect(fixed.version).toBe(2);
    expect(fixed.correction?.reason).toBe("Wrong number of roses returned");
    expect(fixed.history).toHaveLength(1);
    expect(fixed.history[0].lines.find((l) => l.productId === "rose")!.returned).toBe(1);
  });
});

describe("money count", () => {
  it("adds bills and coins and compares with receipts", () => {
    expect(countedCash({ "100": 1, "20": 2, "1": 3 }, 56)).toBe(14356);
    const mk = (method: any, paid: number) => ({ payment: { method, paid, note: "" } }) as any;
    expect(expectedMoney([mk("cash", 4756), mk("cash", 1000), mk("check", 2000), mk("mo", 500), mk("none", 0)])).toEqual({
      cash: 5756, checks: 1, checkTotal: 2000, moneyOrders: 1, moTotal: 500, total: 8256,
    });
  });
  it("counts stores paid in full with no type recorded in the grand total", () => {
    const mk = (method: any, paid: number) => ({ payment: { method, paid, note: "" } }) as any;
    // Woojin: drivers only add up cash, checks and money orders at the end of the route.
    expect(expectedMoney([mk("paid", 4756), mk("paid", 2000), mk("paid", -419), mk("none", 0)]).total).toBe(6337);
  });
});

describe("returns worth more than the delivery", () => {
  it("amount due goes negative and the driver pays the store back", async () => {
    const { defaultPayment, paymentNeedsNote, expectedMoney } = await import("../src/domain/invoice");
    const p = defaultPayment(-419);
    expect(p).toEqual({ method: "paid", paid: -419, note: "" });
    expect(paymentNeedsNote(p, -419)).toBe(false);
    expect(paymentNeedsNote({ method: "none", paid: 0, note: "" }, -419)).toBe(true);
    expect(paymentNeedsNote({ method: "cash", paid: -300, note: "" }, -419)).toBe(true);
    const inv = (paid: number) => ({ payment: { method: "cash", paid, note: "" } }) as any;
    expect(expectedMoney([inv(5000), inv(-419)]).cash).toBe(4581);
    expect(expectedMoney([inv(5000), inv(-419)]).total).toBe(4581);
  });
});
