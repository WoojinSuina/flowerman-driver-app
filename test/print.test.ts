import { describe, it, expect } from "vitest";
import { sampleBundle } from "../src/domain/sample";
import { freshVisit, makeInvoices } from "../src/domain/invoice";
import { receiptLines, WIDTH, wrap, lr, ascii } from "../src/print/receipt";
import { encode, raster, chunks } from "../src/print/escpos";

const B = sampleBundle("2026-12-07");
const s10 = B.stops[0];

const texaco = () => {
  const v = { ...freshVisit(B.id, s10), returned: { rose: 6, bear: 2, large: 1, plus: 1, two: 1, dz: 0 }, payment: { method: "check" as const, paid: 4756, note: "" }, signature: "data:sig" };
  return makeInvoices({ bundle: B, stop: s10, visit: v, driver: "", deviceId: "p", now: "2026-12-07T10:00:00Z", invoiceNo: "126197", existing: {} })[0];
};

describe("receipt layout", () => {
  it("never goes past 48 characters (24 for big text)", () => {
    for (const l of receiptLines(texaco())) {
      if (l.t === "text") expect(l.text.length).toBeLessThanOrEqual(l.big ? WIDTH / 2 : WIDTH);
    }
  });
  it("shows the real totals", () => {
    const text = receiptLines(texaco()).map((l) => (l.t === "text" ? l.text : "")).join("\n");
    expect(text).toContain("Total received: $114.65");
    expect(text).toContain("Total credit: $67.09");
    expect(text).toMatch(/AMOUNT DUE\s+\$47\.56/);
    expect(text).toMatch(/Remaining balance:\s+\$0\.00/);
    expect(text).toContain("Invoice #:");
    expect(text).toContain("CUSTOMER COPY");
    expect(receiptLines(texaco())[0]).toMatchObject({ t: "image", logo: true });
  });
  it("shows retail in its own column between product and price", () => {
    const text = receiptLines(texaco()).map((l) => (l.t === "text" ? l.text : "")).join("\n");
    const credit = text.slice(text.indexOf("RETURNS / CREDIT"));
    expect(credit).toMatch(/Product\s+Retail\s+Price\s+Qty\s+Credit\nRose\s+\$3\.99\s+\$2\.79\s+6\s+\$16\.74/);
    expect(text).toMatch(/Product\s+Retail\s+Price\s+Qty\s+Amount\nRose\s+\$3\.99\s+\$2\.79\s+6\s+\$16\.74/);
    expect(text).not.toMatch(/^\s+Retail \$/m);
  });
  it("shows how the amount due is worked out", () => {
    const text = receiptLines(texaco()).map((l) => (l.t === "text" ? l.text : "")).join("\n");
    expect(text).toMatch(/Total received\s+\$114\.65\nTotal credit \(returns\)\s+- \$67\.09\n\s+-+\nAMOUNT DUE\s+\$47\.56/);
  });
  it("prints the change reason on the receipt", () => {
    const inv = texaco();
    inv.payment = { method: "cash", paid: 3000, note: "Store will pay the rest next week" };
    const text = receiptLines(inv).map((l) => (l.t === "text" ? l.text : "")).join("\n");
    expect(text).toContain("Note: Store will pay the rest next week");
    expect(text).toMatch(/Remaining balance:\s+\$17\.56/);
  });
  it("wraps and cleans text", () => {
    expect(wrap("a ".repeat(60)).every((l) => l.length <= WIDTH)).toBe(true);
    expect(ascii("Valentine’s café")).toBe("Valentine's cafe");
    expect(lr("Date:", "12/07/2026")).toHaveLength(WIDTH);
  });
});

describe("consignment settled receipt", () => {
  it("has Product, Retail, Cost, Qty, Ret, Credit (returned x cost) and no Sold column", () => {
    const s22 = B.stops.find((s) => s.store.num === 22)!;
    const v = { ...freshVisit(B.id, s22), returned: { rose: 4 }, payment: { method: "cash" as const, paid: 1, note: "" } };
    const [settle] = makeInvoices({ bundle: B, stop: s22, visit: v, driver: "", deviceId: "p", now: "t", invoiceNo: "P001", existing: {} });
    const lines = receiptLines(settle).filter((l) => l.t === "text").map((l: any) => l.text);
    const head = lines.find((t) => t.startsWith("Product"))!;
    expect(head).toMatch(/^Product\s+Retail\s+Cost\s+Qty\s+Ret\s+Credit$/);
    expect(lines.join("\n")).not.toMatch(/\bDel\b|\bBack\b/);
    expect(lines.join("\n")).not.toMatch(/Sold/);
    expect(lines.find((t) => t.startsWith("Rose "))).toMatch(/^Rose\s+\$3\.99\s+\$2\.79\s+10\s+4\s+\$11\.16$/);
    for (const t of lines) expect(t.length).toBeLessThanOrEqual(48);
  });
});

describe("ESC/POS bytes", () => {
  it("starts with printer reset and contains the text", () => {
    const b = encode([{ t: "text", text: "HELLO", bold: true }]);
    expect(Array.from(b.slice(0, 2))).toEqual([0x1b, 0x40]);
    expect(new TextDecoder().decode(b)).toContain("HELLO\n");
  });
  it("prints just the product name in bold", () => {
    const b = encode([{ t: "text", text: "Rose      $2.79", boldTo: 10 }]);
    const a = Array.from(b);
    const on = a.findIndex((x, i) => x === 0x1b && a[i + 1] === 0x45 && a[i + 2] === 1);
    const off = a.findIndex((x, i) => i > on && x === 0x1b && a[i + 1] === 0x45 && a[i + 2] === 0);
    expect(new TextDecoder().decode(b.slice(on + 3, off)).trim()).toBe("Rose");
    expect(new TextDecoder().decode(b.slice(off + 3))).toContain("$2.79");
  });
  it("encodes a raster image with the right header", () => {
    const px = new Uint8Array(10 * 2); px[0] = 1; px[9] = 1;
    const r = raster({ width: 10, height: 2, px });
    expect(r.slice(0, 8)).toEqual([0x1d, 0x76, 0x30, 0, 2, 0, 2, 0]);
    expect(r[8]).toBe(0x80); // first pixel
    expect(r[9]).toBe(0x40); // pixel 9 -> second byte, bit 1
    expect(r.length).toBe(8 + 2 * 2);
  });
  it("splits into small pieces for Bluetooth", () => {
    expect(chunks(new Uint8Array(1100)).map((c) => c.length)).toEqual([512, 512, 76]);
  });
});

describe("pay-back receipt", () => {
  it("shows a negative amount due and the money paid back", () => {
    const s10 = B.stops.find((s) => s.store.num === 10)!;
    const v = { ...freshVisit(B.id, s10), delivered: { rose: 1 }, returned: { rose: 6, bear: 1 }, payment: { method: "cash" as const, paid: 0, note: "" } };
    const [inv0] = makeInvoices({ bundle: B, stop: s10, visit: v, driver: "", deviceId: "p", now: "t", invoiceNo: "1000001", existing: {} });
    const due = inv0.totals.due;
    expect(due).toBe(279 - 6 * 279 - 1399);
    const [inv] = makeInvoices({ bundle: B, stop: s10, visit: { ...v, payment: { method: "cash", paid: due, note: "" } }, driver: "", deviceId: "p", now: "t", invoiceNo: "1000001", existing: {} });
    const text = receiptLines(inv).filter((l) => l.t === "text").map((l: any) => l.text).join("\n");
    expect(text).toMatch(/AMOUNT DUE\s+-\$27\.94/);
    expect(text).toMatch(/Paid back to store \(cash\):\s+\$27\.94/);
    expect(text).toMatch(/Remaining balance:\s+\$0\.00/);
  });
});
