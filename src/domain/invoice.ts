import type {
  Invoice, InvoiceKind, InvoiceLine, InvoiceTotals, Payment, Product, Qty, RouteBundle, StopPlan, Visit, Cents,
} from "./types";

export const isConsign = (s: StopPlan) => s.store.type === "consign" && s.store.kind !== "salon";
export const isSalon = (s: StopPlan) => s.store.kind === "salon";
export const hasReturns = (s: StopPlan) => !isSalon(s);

/** Products this store carries, in the office's product order. */
export const carried = (products: Product[], s: StopPlan) => products.filter((p) => s.prices[p.id]);

/** Products a consignment store can return: whatever was on last week's invoice. */
export const returnable = (products: Product[], s: StopPlan) =>
  isConsign(s)
    ? products.filter((p) => (s.lastDrop?.qty[p.id] ?? 0) > 0)
    : carried(products, s).filter((p) => !p.noReturns);

export const freshVisit = (bundleId: string, s: StopPlan): Visit => ({
  key: `${bundleId}:${s.store.num}`,
  bundleId,
  storeNum: s.store.num,
  delivered: { ...s.preset },
  returned: {},
  signature: null,
  payment: null,
  invoiceKeys: [],
  status: "open",
});

const q = (x: Qty, id: string) => Math.max(0, Math.floor(x[id] ?? 0));

export interface StopMath {
  kind: "cash" | "salon" | "consign";
  received: Cents; // today's delivery value
  credit: Cents; // cash stores: returns credited
  sold: Cents; // consignment: last week's flowers that sold
  due: Cents; // what the store pays today
  lastValue: Cents; // consignment: value of last week's delivery
  returnedValue: Cents; // consignment: value of what came back
}

export function stopMath(products: Product[], s: StopPlan, v: Pick<Visit, "delivered" | "returned">): StopMath {
  const received = carried(products, s).reduce((t, p) => t + q(v.delivered, p.id) * s.prices[p.id].price, 0);
  if (isSalon(s)) return { kind: "salon", received, credit: 0, sold: 0, due: received, lastValue: 0, returnedValue: 0 };
  if (isConsign(s)) {
    const ld = s.lastDrop;
    let lastValue = 0, returnedValue = 0;
    if (ld)
      for (const p of returnable(products, s)) {
        const price = ld.prices[p.id]?.price ?? s.prices[p.id]?.price ?? 0;
        const last = q(ld.qty, p.id);
        lastValue += last * price;
        returnedValue += Math.min(last, q(v.returned, p.id)) * price;
      }
    const sold = lastValue - returnedValue;
    return { kind: "consign", received, credit: 0, sold, due: sold, lastValue, returnedValue };
  }
  const credit = returnable(products, s).reduce((t, p) => t + q(v.returned, p.id) * s.prices[p.id].price, 0);
  return { kind: "cash", received, credit, sold: 0, due: received - credit, lastValue: 0, returnedValue: 0 };
}

/** Max returns allowed for a product. Consignment: can't return more than was left last week. */
export const maxReturn = (s: StopPlan, productId: string) =>
  isConsign(s) ? (s.lastDrop?.qty[productId] ?? 0) : 999;

/** Negative due = returns were worth more than today's delivery: the driver pays the store back in cash (paid is negative). */
export const defaultPayment = (due: Cents): Payment => ({ method: due === 0 ? "none" : "paid", paid: due, note: "" });

/** Paid amount differs from the full amount (or not paid at all): a written reason is required. */
export const paymentNeedsNote = (p: Payment, due: Cents) =>
  due !== 0 && (p.method === "none" ? true : p.paid !== due);

export const paymentOk = (p: Payment, due: Cents) => !paymentNeedsNote(p, due) || p.note.trim().length > 0;

export const paidAmount = (p: Payment | null) => (!p || p.method === "none" ? 0 : p.paid);

export function buildLines(products: Product[], s: StopPlan, v: Visit, kind: InvoiceKind): InvoiceLine[] {
  if (kind === "consign-settle") {
    const ld = s.lastDrop!;
    return returnable(products, s).map((p) => {
      const pr = ld.prices[p.id] ?? s.prices[p.id];
      const last = q(ld.qty, p.id), ret = Math.min(last, q(v.returned, p.id));
      return { productId: p.id, name: p.name, price: pr.price, retail: pr.retail, delivered: 0, returned: ret, lastDelivered: last, sold: last - ret };
    });
  }
  return carried(products, s)
    .map((p) => ({
      productId: p.id,
      name: p.name,
      price: s.prices[p.id].price,
      retail: s.prices[p.id].retail,
      delivered: q(v.delivered, p.id),
      returned: kind === "cash" && !p.noReturns ? q(v.returned, p.id) : 0,
    }))
    .filter((l) => l.delivered > 0 || l.returned > 0);
}

export function lineTotals(kind: InvoiceKind, lines: InvoiceLine[]): InvoiceTotals {
  const received = lines.reduce((t, l) => t + l.delivered * l.price, 0);
  const credit = lines.reduce((t, l) => t + l.returned * l.price, 0);
  const sold = lines.reduce((t, l) => t + (l.sold ?? 0) * l.price, 0);
  const due = kind === "cash" ? received - credit : kind === "salon" ? received : kind === "consign-settle" ? sold : 0;
  return { received, credit: kind === "cash" ? credit : 0, sold, due };
}

export interface PrintContext {
  bundle: RouteBundle;
  stop: StopPlan;
  visit: Visit;
  driver: string;
  deviceId: string;
  now: string; // ISO time
  /** Invoice number for today's paper. Reused on corrections. */
  invoiceNo: string;
  /** Existing invoices for this visit (on a correction), by key. */
  existing: Record<string, Invoice | undefined>;
}

/**
 * Turns a finished stop into the invoice(s) to print and save.
 * Cash/salon: one invoice. Consignment: last week's invoice settled + today's delivery invoice.
 * On a correction the same invoice numbers are kept, the version goes up and the old version goes to history.
 */
export function makeInvoices(c: PrintContext): Invoice[] {
  const { bundle, stop: s, visit: v } = c;
  const kinds: { kind: InvoiceKind; no: string; deliveryDate: string; pay: boolean }[] = isSalon(s)
    ? [{ kind: "salon", no: c.invoiceNo, deliveryDate: bundle.date, pay: true }]
    : isConsign(s)
      ? [
          ...(s.lastDrop ? [{ kind: "consign-settle" as const, no: s.lastDrop.invoiceNo, deliveryDate: s.lastDrop.date, pay: true }] : []),
          { kind: "consign-drop", no: c.invoiceNo, deliveryDate: bundle.date, pay: false },
        ]
      : [{ kind: "cash", no: c.invoiceNo, deliveryDate: bundle.date, pay: true }];

  return kinds.map(({ kind, no, deliveryDate, pay }) => {
    const key = `${no}:${kind}`;
    const lines = buildLines(bundle.products, s, v, kind);
    const totals = lineTotals(kind, lines);
    const prev = c.existing[key];
    const base: Invoice = {
      key, no, kind,
      bundleId: bundle.id, route: bundle.route, season: bundle.season,
      store: s.store, deliveryDate, visitDate: bundle.date,
      lines, totals,
      payment: pay ? v.payment : null,
      signature: v.signature,
      version: 1, history: [],
      driver: c.driver, deviceId: c.deviceId, updatedAt: c.now,
    };
    if (!prev) return base;
    const reason = v.fixing ?? "Corrected";
    return {
      ...base,
      version: prev.version + 1,
      correction: { reason, at: c.now },
      history: [
        ...prev.history,
        { version: prev.version, lines: prev.lines, totals: prev.totals, payment: prev.payment, signature: prev.signature, savedAt: prev.updatedAt, reason: prev.correction?.reason },
      ],
    };
  });
}

/** What the money count should come to, from the latest version of every paid invoice on the route. */
export function expectedMoney(invoices: Invoice[]) {
  // Money paid back to a store is negative, so it lowers the cash the driver should have.
  const paid = invoices.filter((i) => i.payment && i.payment.method !== "none" && i.payment.paid !== 0);
  const by = (m: string) => paid.filter((i) => i.payment!.method === m);
  const sum = (xs: Invoice[]) => xs.reduce((t, i) => t + i.payment!.paid, 0);
  return {
    cash: sum(by("cash")),
    checks: by("check").length,
    checkTotal: sum(by("check")),
    moneyOrders: by("mo").length,
    moTotal: sum(by("mo")),
    /** Everything the driver should have at the end: cash + checks + money orders, minus what was paid back. */
    total: sum(paid),
  };
}

export const BILLS = [100, 50, 20, 10, 5, 1];

export const countedCash = (bills: Record<string, number>, coins: Cents) =>
  BILLS.reduce((t, b) => t + Math.max(0, Math.floor(bills[String(b)] || 0)) * b * 100, 0) + Math.max(0, coins);
