import { describe, it, expect } from "vitest";
import { readStoreList, type Cell } from "../src/domain/storeList";
import { checkList } from "../server/import";
import { receiptLines, WIDTH } from "../src/print/receipt";
import { sampleBundle } from "../src/domain/sample";
import { freshVisit, makeInvoices } from "../src/domain/invoice";

const products: Cell[][] = [["Product", "Cost", "Retail"], ["ROSE", 2.79, 3.99], ["BEAR", "13.99", null]];
const head = ["Store #", "Name", "Type", "Route", "Stop", "Same store as", "ROSE", "BEAR"];
const read = (...rows: Cell[][]) => readStoreList({ Products: products, Stores: [head, ...rows] });

describe("store list", () => {
  it("reads stores, types, links and amounts; blank = not carried, 0 = carried", () => {
    const { list, problems } = read([1, "A", "Consignment", "Rt.1", 1, null, 6, 0], [9, "A", "consignment", "Rt.2", 1, 1, 5, null], [3, "SPA", "Nail salon", "Rt.2", 2, null, null, null]);
    expect(problems).toEqual([]);
    expect(list.products).toEqual([{ name: "ROSE", price: 279, retail: 399 }, { name: "BEAR", price: 1399, retail: null }]);
    expect(list.stores[0]).toMatchObject({ type: "consign", kind: "gas", qty: { ROSE: 6, BEAR: 0 } });
    expect(list.stores[1]).toMatchObject({ sameAs: 1, qty: { ROSE: 5 } });
    expect(list.stores[2]).toMatchObject({ kind: "salon", qty: {} });
    expect(checkList(list)).toBeNull();
  });
  it("reads the optional No returns column", () => {
    const { list } = readStoreList({ Products: [["Product", "Cost", "Retail", "No returns"], ["ROSE", 2.79, 3.99, null], ["ROSE PETALS", 3.5, 7.99, "Yes"]], Stores: [["Store #", "Name", "Type", "Route", "Stop", "ROSE", "ROSE PETALS"], [1, "SPA", "Nail salon", "Rt.1", 1, null, 20]] });
    expect(list.products.map((p) => !!p.noReturns)).toEqual([false, true]);
    expect(list.stores[0].qty).toEqual({ "ROSE PETALS": 20 });
  });
  it("reports anything unclear instead of guessing", () => {
    const { problems } = read([1, "A", "", "Rt.1", 1, null, 6, 0], [1, "B", "Cash", "Rt.1", 2, null, 1, 1], [2, "C", "Cash", "Rt.1", 1, null, 1.5, 1], [4, "D", "Cash", "Rt.1", 4, 77, 1, 1]);
    expect(problems.join("\n")).toMatch(/Type must be[^]*used twice[^]*already has a stop 1[^]*ROSE must be a whole number[^]*#77/);
  });
});

it("a long store name continues on the next receipt line instead of being cut off", () => {
  const b = sampleBundle("2027-01-05"), stop = b.stops[0];
  stop.store.name = "SAMPLE FOOD MART 12345 NORTH EXAMPLE BOULEVARD SPRINGFIELD";
  const [inv] = makeInvoices({ bundle: b, stop, visit: freshVisit(b.id, stop), driver: "", deviceId: "d", now: "2027-01-05T12:00:00Z", invoiceNo: "1", existing: {} });
  const text = receiptLines(inv).flatMap((l) => (l.t === "text" ? [l.text] : []));
  expect(text.every((t) => t.length <= WIDTH)).toBe(true);
  expect(text.join(" ").replace(/\s+/g, " ")).toContain(stop.store.name);
});
