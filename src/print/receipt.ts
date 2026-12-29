/**
 * Receipt layout for an 80mm thermal printer: 48 characters per line in the normal font.
 * The same line list drives the printer (escpos.ts) and the on-screen preview, so what you
 * see on the phone is what prints.
 */
import type { Invoice } from "../domain/types";
import { money, usDate } from "../domain/money";
import { paidAmount } from "../domain/invoice";
import { HEADER } from "./logo";

export const WIDTH = 48;

export type RLine =
  | { t: "text"; text: string; align?: "l" | "c" | "r"; bold?: boolean; big?: boolean; boldTo?: number /* bold only the first N characters (the product name) */ }
  | { t: "rule"; ch: "-" | "=" }
  | { t: "image"; dataUrl: string; logo?: boolean }
  | { t: "feed"; n: number };

export const BUSINESS = {
  name: "FLOWERMAN",
  lines: ["1915 Peters Rd #304", "Irving, TX 75061", "(972) 922-2344"],
};

/** Thermal printers only know plain ASCII in the default code page. */
export const ascii = (s: string) =>
  s
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, "-")
    .replace(/…/g, "...")
    .normalize("NFKD")
    .replace(/[^\x20-\x7E]/g, "");

export const wrap = (s: string, w = WIDTH): string[] => {
  const out: string[] = [];
  for (const para of ascii(s).split("\n")) {
    let line = "";
    for (const word of para.split(/\s+/).filter(Boolean)) {
      if (word.length > w) {
        if (line) out.push(line), (line = "");
        for (let i = 0; i < word.length; i += w) out.push(word.slice(i, i + w));
        continue;
      }
      if (!line) line = word;
      else if (line.length + 1 + word.length <= w) line += " " + word;
      else out.push(line), (line = word);
    }
    if (line) out.push(line);
  }
  return out;
};

const fit = (s: string, n: number) => (s.length > n ? s.slice(0, n) : s);
export const lr = (l: string, r: string, w = WIDTH) => {
  l = ascii(l); r = ascii(r);
  const room = w - r.length - 1;
  return fit(l, Math.max(0, room)).padEnd(Math.max(0, room)) + " " + r;
};
/** Columns: first is left-aligned, the rest right-aligned. */
export const cols = (vals: string[], widths: number[]) =>
  vals.map((v, i) => (i === 0 ? fit(ascii(v), widths[i]).padEnd(widths[i]) : fit(ascii(v), widths[i]).padStart(widths[i]))).join("");

const T = (text: string, o: Partial<Extract<RLine, { t: "text" }>> = {}): RLine => ({ t: "text", text: ascii(text), ...o });
const METHOD: Record<string, string> = { paid: "", cash: "Cash", check: "Check", mo: "Money Order", none: "Not paid" };

const C5R = [16, 8, 8, 5, 11]; // product, retail, price, qty, amount
const C6 = [15, 7, 7, 5, 5, 9]; // product, retail, cost, qty (last week), returned, credit (returned x cost)

export interface ReceiptOpts {
  preview?: boolean; // office preview before the stop: not printed yet
}

export function receiptLines(inv: Invoice, _o: ReceiptOpts = {}): RLine[] {
  const L: RLine[] = [];
  const push = (...x: RLine[]) => L.push(...x);
  const rule = (ch: "-" | "=" = "-") => push({ t: "rule", ch });
  const total = (label: string, v: number) => push(T(lr("", `${label} ${money(v)}`), { bold: true }));

  // Compact header: logo, name, address and phone in one band (the address is drawn in the picture).
  push({ t: "image", dataUrl: HEADER, logo: true });
  rule();

  if (inv.correction) {
    push(T("*** CORRECTED RECEIPT ***", { align: "c", bold: true }));
    wrap("Replaces the receipt printed earlier for this invoice. Throw the old one away.").forEach((l) => push(T(l)));
    wrap("Reason: " + inv.correction.reason).forEach((l) => push(T(l)));
    rule();
  }
  if (inv.kind === "consign-settle") push(T("CONSIGNMENT - LAST WEEK'S INVOICE", { align: "c", bold: true }), T("SETTLED", { align: "c", bold: true }));
  if (inv.kind === "consign-drop") push(T("CONSIGNMENT - DELIVERY INVOICE", { align: "c", bold: true }));

  // Two facts per line to keep the receipt short.
  if (inv.kind === "consign-settle") {
    push(T(lr("Delivered: " + usDate(inv.deliveryDate), "Settled: " + usDate(inv.visitDate))));
    push(T(lr("Invoice #: " + inv.no, "")));
  } else push(T(lr("Date: " + usDate(inv.deliveryDate), "Invoice #: " + inv.no)));
  // Real store names often include the address, so long ones continue on the next line.
  const label = `Store #${inv.store.num}  `;
  wrap(inv.store.name, WIDTH - label.length).forEach((l, i) => push(T((i ? " ".repeat(label.length) : label) + l, { bold: true })));
  const where = [inv.store.addr, inv.store.city].filter(Boolean).join(", ");
  if (where) wrap(where).forEach((l) => push(T(l)));
  rule("=");

  const delivered = (title: string) => {
    push(T(`[ ${title} ]`, { bold: true }), T(cols(["Product", "Retail", "Price", "Qty", "Amount"], C5R), { bold: true }));
    inv.lines.filter((l) => l.delivered > 0).forEach((l) => {
      push(T(cols([l.name, l.retail ? money(l.retail) : "", money(l.price), String(l.delivered), money(l.delivered * l.price)], C5R), { boldTo: C5R[0] }));
    });
  };

  const payment = () => {
    const due = inv.totals.due; // negative: we pay the store back
    rule("=");
    // How the amount due is worked out
    if (inv.kind === "cash") {
      push(T(lr("Total received", money(inv.totals.received))));
      push(T(lr("Total credit (returns)", "- " + money(inv.totals.credit))));
      push(T(lr("", "-----------")));
    } else if (inv.kind === "consign-settle") {
      const last = inv.lines.reduce((t, l) => t + (l.lastDelivered ?? 0) * l.price, 0);
      const back = inv.lines.reduce((t, l) => t + l.returned * l.price, 0);
      push(T(lr("Last week's delivery", money(last))));
      push(T(lr("Returned", "- " + money(back))));
      push(T(lr("", "-----------")));
    }
    // Printed double size so the amount due stands out (Woojin).
    push(T(lr("AMOUNT DUE", money(due), WIDTH / 2), { bold: true, big: true }));
    if (due < 0) wrap("Returns are more than today's delivery, so we pay the store back.").forEach((l) => push(T(l)));
    const p = inv.payment;
    // The receipt prints before the store pays, so "paid in full" isn't printed. Only an exception
    // (different amount, not paid) shows, on a reprint after the driver recorded it.
    if (p && !(p.method === "paid" && p.paid === due && !p.note.trim())) {
      const paid = paidAmount(p);
      rule();
      push(T("[ PAYMENT ]", { bold: true }));
      if (due < 0) {
        if (p.method === "none") push(T(lr("Not paid back. Store credit:", money(-due)), { bold: true }));
        else {
          push(T(lr("Paid back to store:", money(-paid))));
          push(T(lr("Remaining balance:", money(due - paid)), { bold: true }));
        }
      } else {
        if (p.method !== "paid") push(T(lr("Payment method:", METHOD[p.method])));
        push(T(lr("Amount paid:", money(paid))));
        push(T(lr("Remaining balance:", money(Math.max(0, due - paid))), { bold: true }));
      }
      if (p.note.trim()) wrap("Note: " + p.note.trim()).forEach((l) => push(T(l)));
    }
  };

  if (inv.kind === "cash" || inv.kind === "salon") {
    delivered(inv.kind === "salon" ? "PETALS RECEIVED" : "FLOWERS RECEIVED");
    total("Total received:", inv.totals.received);
    if (inv.kind === "cash") {
      rule();
      push(T("[ RETURNS / CREDIT ]", { bold: true }));
      const rets = inv.lines.filter((l) => l.returned > 0);
      if (!rets.length) push(T("No returns"));
      else {
        push(T(cols(["Product", "Retail", "Price", "Qty", "Credit"], C5R), { bold: true }));
        rets.forEach((l) => {
          push(T(cols([l.name, l.retail ? money(l.retail) : "", money(l.price), String(l.returned), money(l.returned * l.price)], C5R), { boldTo: C5R[0] }));
        });
      }
      total("Total credit:", inv.totals.credit);
    }
    payment();
  }

  if (inv.kind === "consign-settle") {
    push(T("[ LAST WEEK'S DELIVERY - RETURNED ]", { bold: true }), T(cols(["Product", "Retail", "Cost", "Qty", "Ret", "Credit"], C6), { bold: true }));
    inv.lines.forEach((l) => {
      push(T(cols([l.name, l.retail ? money(l.retail) : "", money(l.price), String(l.lastDelivered ?? 0), String(l.returned), money(l.returned * l.price)], C6), { boldTo: C6[0] }));
    });
    payment();
  }

  if (inv.kind === "consign-drop") {
    delivered("FLOWERS DELIVERED");
    total("Total delivered:", inv.totals.received);
    rule();
    wrap("Not due today. Next visit we count the unsold flowers and the store pays only for what sold.").forEach((l) => push(T(l)));
  }

  if (inv.signature) push({ t: "image", dataUrl: inv.signature });
  else push({ t: "feed", n: 3 });
  push(T("________________________________"));
  push(T(inv.kind === "consign-drop" ? "Received by (store employee)" : "Employee signature"));
  push(T(inv.kind === "consign-drop" ? "*** STORE KEEPS THIS COPY ***" : "*** CUSTOMER COPY ***", { align: "c", bold: true }));
  if (inv.version > 1) push(T(`Version ${inv.version}`, { align: "c" }));
  push({ t: "feed", n: 3 });
  return L;
}
