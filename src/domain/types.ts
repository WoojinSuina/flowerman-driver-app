/** Money is always whole cents, never floating dollars. */
export type Cents = number;

export type Season = "regular" | "val" | "mom";
export type StoreType = "cash" | "consign";
export type StoreKind = "gas" | "salon";
/** "paid": paid in full, type not recorded (Woojin: drivers only add up cash, checks and money orders at the end of the route). */
export type PayMethod = "paid" | "cash" | "check" | "mo" | "none";

export interface Product {
  id: string;
  name: string;
  /** Rose petals: nothing comes back, so no returns section. */
  noReturns?: boolean;
}

export interface Store {
  num: number;
  name: string;
  addr: string;
  city: string;
  type: StoreType;
  kind: StoreKind;
}

/** What this store pays FLOWERMAN for a product, and the store's own shelf price. */
export interface StorePrice {
  price: Cents;
  retail: Cents | null;
}

export type Qty = Record<string, number>;

/** Last week's delivery invoice at a consignment store, settled at this visit. */
export interface LastDrop {
  invoiceNo: string;
  date: string; // YYYY-MM-DD
  qty: Qty;
  prices: Record<string, StorePrice>;
}

export interface StopPlan {
  store: Store;
  /** Only products this store carries are listed. */
  prices: Record<string, StorePrice>;
  preset: Qty;
  lastDrop?: LastDrop;
}

/** Everything a driver downloads before leaving, so the whole route works with no signal. */
export interface RouteBundle {
  id: string; // route + date
  route: string;
  date: string; // YYYY-MM-DD
  season: Season;
  downloadedAt: string;
  products: Product[];
  stops: StopPlan[];
  sample?: boolean;
  /** Practice copy of a real route: the bar shown at the top of its stop list. */
  practiceNote?: string;
}

export interface Payment {
  method: PayMethod;
  paid: Cents;
  /** Required whenever paid differs from the amount due. */
  note: string;
}

export type InvoiceKind = "cash" | "salon" | "consign-settle" | "consign-drop";

export interface InvoiceLine {
  productId: string;
  name: string;
  price: Cents;
  retail: Cents | null;
  delivered: number;
  returned: number;
  /** consign-settle only: what was delivered last week. */
  lastDelivered?: number;
  sold?: number;
}

export interface InvoiceTotals {
  received: Cents;
  credit: Cents;
  sold: Cents;
  due: Cents;
}

export interface InvoiceSnapshot {
  version: number;
  lines: InvoiceLine[];
  totals: InvoiceTotals;
  payment: Payment | null;
  signature: string | null;
  savedAt: string;
  reason?: string; // why this version replaced the previous one
}

/**
 * One printed document. Every line is kept forever (never only totals),
 * so the office and later the AI can see what sells where.
 */
export interface Invoice {
  key: string; // `${no}:${kind}`
  no: string;
  kind: InvoiceKind;
  bundleId: string;
  route: string;
  season: Season;
  store: Store;
  deliveryDate: string; // date the flowers on it were delivered
  visitDate: string; // date this paper was printed / settled
  lines: InvoiceLine[];
  totals: InvoiceTotals;
  payment: Payment | null;
  signature: string | null;
  version: number;
  correction?: { reason: string; at: string };
  /** Earlier versions, oldest first. The current one is not in here. */
  history: InvoiceSnapshot[];
  driver: string;
  deviceId: string;
  updatedAt: string;
}

export interface Visit {
  key: string; // `${bundleId}:${storeNum}`
  bundleId: string;
  storeNum: number;
  delivered: Qty;
  returned: Qty;
  signature: string | null;
  payment: Payment | null;
  invoiceKeys: string[];
  status: "open" | "done";
  invoiceNo?: string; // today's number, taken at first print and kept on corrections
  fixing?: string; // reason, while a printed invoice is being corrected
  doneAt?: string;
}

export interface CashCount {
  bills: Record<string, number>; // "100" -> count
  coins: Cents;
  checks: number;
  moneyOrders: number;
  /** Added up at the end of the route (Woojin): total of all checks and of all money orders. */
  checkTotal?: Cents;
  moTotal?: Cents;
  /** Each check / money order amount, entered one by one (Woojin: there can be several). */
  checkAmounts?: Cents[];
  moAmounts?: Cents[];
}

export interface MoneyCountVersion {
  count: CashCount;
  expected: { cash: Cents; checks: number; checkTotal: Cents; moneyOrders: number; moTotal: Cents; total?: Cents };
  note: string;
  recountReason?: string;
  savedAt: string;
}

export interface MoneyCount {
  bundleId: string;
  versions: MoneyCountVersion[]; // first count kept, recounts appended
}
