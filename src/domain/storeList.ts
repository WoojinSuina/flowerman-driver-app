/** Reads the store list spreadsheet (sheets "Products" and "Stores") into something the office can load. Never guesses: anything unclear is a problem. */
import { parseMoney } from "./money";

export type Cell = string | number | null;
export type Sheets = Record<string, Cell[][]>;
export interface ListProduct { name: string; price: number; retail: number | null; noReturns?: boolean }
export interface ListStore {
  num: number; name: string; addr: string; city: string;
  type: "cash" | "consign"; kind: "gas" | "salon";
  route: string; stop: number; sameAs: number | null;
  /** By product name. A product left blank isn't carried; 0 means carried, normally none. */
  qty: Record<string, number>;
}
export interface StoreList { products: ListProduct[]; stores: ListStore[] }

export const nameKey = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");
const str = (c: Cell | undefined) => (c === null || c === undefined ? "" : String(c).trim());
const whole = (c: Cell | undefined) => (/^\d+$/.test(str(c)) ? Number(str(c)) : null);
const cents = (c: Cell | undefined) => (typeof c === "number" ? (c >= 0 ? Math.round(c * 100) : null) : parseMoney(str(c)));
const TYPES: Record<string, Pick<ListStore, "type" | "kind">> = {
  cash: { type: "cash", kind: "gas" },
  consignment: { type: "consign", kind: "gas" },
  "nail salon": { type: "cash", kind: "salon" },
};

export function readStoreList(sheets: Sheets): { list: StoreList; problems: string[] } {
  const problems: string[] = [];
  const list: StoreList = { products: [], stores: [] };
  const table = (sheet: string, need: string[]) => {
    const rows = sheets[sheet];
    if (!rows?.length) { problems.push(`The file has no "${sheet}" sheet.`); return null; }
    const head = rows[0].map((c) => nameKey(str(c)));
    const missing = need.filter((n) => !head.includes(nameKey(n)));
    if (missing.length) { problems.push(`The "${sheet}" sheet is missing: ${missing.join(", ")}.`); return null; }
    return { head, get: (r: Cell[], n: string) => r[head.indexOf(nameKey(n))], rows: rows.slice(1).map((r, i) => ({ r, line: i + 2 })).filter(({ r }) => r.some((c) => str(c) !== "")) };
  };

  const pt = table("Products", ["Product", "Cost", "Retail"]);
  for (const { r, line } of pt?.rows ?? []) {
    const name = str(pt!.get(r, "Product")), price = cents(pt!.get(r, "Cost")), rawRetail = pt!.get(r, "Retail");
    const retail = str(rawRetail) === "" ? null : cents(rawRetail);
    if (!name) problems.push(`Products row ${line}: no product name.`);
    else if (list.products.some((p) => nameKey(p.name) === nameKey(name))) problems.push(`Products row ${line}: ${name} is listed twice.`);
    else if (price === null || (str(rawRetail) !== "" && retail === null)) problems.push(`Products row ${line}: ${name} needs prices like 2.79.`);
    else list.products.push({ name, price, retail, ...(nameKey(str(pt!.get(r, "No returns"))) === "yes" ? { noReturns: true } : {}) });
  }

  const st = table("Stores", ["Store #", "Name", "Type", "Route", "Stop", ...list.products.map((p) => p.name)]);
  const nums = new Set<number>(), spots = new Set<string>();
  for (const { r, line } of st?.rows ?? []) {
    const num = whole(st!.get(r, "Store #")), name = str(st!.get(r, "Name")), route = str(st!.get(r, "Route")), stop = whole(st!.get(r, "Stop"));
    const t = TYPES[nameKey(str(st!.get(r, "Type")))];
    const who = `Stores row ${line}${num ? ` (#${num})` : ""}`;
    const bad = (m: string) => problems.push(`${who}: ${m}`);
    if (!num) { bad("needs a store number."); continue; }
    if (nums.has(num)) { bad("this store number is used twice."); continue; }
    nums.add(num);
    if (!name) bad("no store name.");
    if (!t) bad("Type must be Cash, Consignment or Nail salon.");
    if (!route || !stop) bad("needs a route and a stop number.");
    else if (spots.has(nameKey(route) + ":" + stop)) bad(`${route} already has a stop ${stop}.`);
    else spots.add(nameKey(route) + ":" + stop);
    const same = str(st!.get(r, "Same store as"));
    if (same && !whole(same)) bad('"Same store as" must be a store number.');
    const qty: Record<string, number> = {};
    for (const p of list.products) {
      const c = st!.get(r, p.name);
      if (str(c) === "") continue;
      const n = whole(c);
      if (n === null) bad(`${p.name} must be a whole number.`); else qty[p.name] = n;
    }
    list.stores.push({ num, name, addr: str(st!.get(r, "Address")), city: str(st!.get(r, "City")), ...(t ?? TYPES.cash), route, stop: stop ?? 0, sameAs: whole(same) || null, qty });
  }
  for (const s of list.stores) if (s.sameAs) {
    const o = list.stores.find((x) => x.num === s.sameAs);
    if (!o || o.num === s.num || o.sameAs) problems.push(`#${s.num}: "Same store as" #${s.sameAs} must be another store in the list that isn't itself linked.`);
    else if (o.type !== s.type || o.kind !== s.kind) problems.push(`#${s.num} and #${o.num} are the same store but have different types.`);
  }
  if (!problems.length && !list.stores.length) problems.push("The file has no stores in it.");
  return { list, problems };
}
