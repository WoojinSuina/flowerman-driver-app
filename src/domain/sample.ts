/**
 * SAMPLE route for trying the app before the office system exists.
 * Store #10 TEXACO and its prices come from a real paper invoice; every other store,
 * address and number is made up. Rose petal unit and price ($15/bag) are a guess.
 */
import type { Product, RouteBundle, StopPlan, Store, StorePrice, Qty } from "./types";

export const SAMPLE_PRODUCTS: Product[] = [
  { id: "rose", name: "Rose" },
  { id: "bear", name: "With Bear" },
  { id: "large", name: "Large Bouquet" },
  { id: "plus", name: "Bouquet Plus" },
  { id: "two", name: "2 Rose Bouquet" },
  { id: "dz", name: "DZ Rose Bouquet" },
  { id: "petal", name: "Rose Petals (bag)", noReturns: true },
];

const BASE: Record<string, StorePrice> = {
  rose: { price: 279, retail: 399 },
  bear: { price: 1399, retail: 1999 },
  large: { price: 1189, retail: 1699 },
  plus: { price: 629, retail: 899 },
  two: { price: 419, retail: 599 },
  dz: { price: 1959, retail: 2799 },
};
const ids = ["rose", "bear", "large", "plus", "two", "dz"];
const qty = (arr: number[], keys = ids): Qty => Object.fromEntries(keys.map((k, i) => [k, arr[i] ?? 0]));

const gas = (num: number, name: string, type: "cash" | "consign" = "cash", addr = "Sample address"): Store =>
  ({ num, name, addr, city: "Irving, TX", type, kind: "gas" });

const lastWeek = (date: string) => {
  const d = new Date(date + "T12:00:00");
  d.setDate(d.getDate() - 7);
  return d.toISOString().slice(0, 10);
};

export function sampleBundle(date: string): RouteBundle {
  const prev = lastWeek(date);
  const stop = (store: Store, preset: number[], over: Partial<Record<string, StorePrice | null>> = {}, last?: number[]): StopPlan => {
    const prices: Record<string, StorePrice> = {};
    for (const k of ids) {
      const o = over[k];
      if (o === null) continue;
      prices[k] = o ?? BASE[k];
    }
    const s: StopPlan = { store, prices, preset: qty(preset) };
    if (store.type === "consign" && last) {
      s.lastDrop = { invoiceNo: String(126100 + store.num), date: prev, qty: qty(last), prices };
    }
    return s;
  };
  const stops: StopPlan[] = [
    stop({ ...gas(10, "TEXACO", "cash", "397 E Southwest Pkwy"), city: "" }, [6, 2, 3, 1, 2, 1]),
    stop(gas(14, "SHELL"), [8, 2, 2, 2, 2, 0], { rose: { price: 299, retail: 429 }, dz: null }),
    stop(gas(22, "VALERO", "consign"), [10, 3, 2, 1, 3, 1], { bear: { price: 1449, retail: 1999 } }, [10, 3, 2, 2, 3, 1]),
    stop(gas(70, "MOBIL"), [6, 1, 2, 1, 2, 0], { dz: null }),
    stop(gas(71, "CITGO"), [8, 2, 2, 1, 2, 1]),
    {
      store: { num: 90, name: "LUXE NAILS", addr: "Sample address", city: "Irving, TX", type: "cash", kind: "salon" },
      prices: { petal: { price: 1500, retail: null } },
      preset: { petal: 3 },
    },
    stop(gas(73, "CHEVRON"), [6, 2, 2, 1, 2, 1]),
    stop(gas(74, "VALERO", "consign"), [8, 1, 2, 1, 2, 0], { dz: null }, [8, 1, 3, 1, 2, 0]),
  ];
  return {
    id: `Irving:${date}:sample`,
    route: "Irving",
    date,
    season: "regular",
    downloadedAt: new Date().toISOString(),
    products: SAMPLE_PRODUCTS,
    stops,
    sample: true,
  };
}
