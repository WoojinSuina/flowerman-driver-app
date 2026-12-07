/** Fills an EMPTY office with the practice Irving route, so the office can be tried before real data is entered. */
import type { D1Database } from "@cloudflare/workers-types";
import { sampleBundle, SAMPLE_PRODUCTS } from "../src/domain/sample";

export function sampleSetup(db: D1Database) {
  const b = sampleBundle(new Date().toISOString().slice(0, 10));
  const q: ReturnType<D1Database["prepare"]>[] = [];
  const seasons = ["regular", "val", "mom"];
  SAMPLE_PRODUCTS.forEach((p, i) => q.push(db.prepare("INSERT INTO products (id,name,no_returns,sort) VALUES (?,?,?,?)").bind(p.id, p.name, p.noReturns ? 1 : 0, i + 1)));
  const usual: Record<string, { price: number; retail: number | null }> = {};
  for (const s of b.stops) for (const [id, pr] of Object.entries(s.prices)) usual[id] ??= pr;
  for (const [id, pr] of Object.entries(usual)) for (const se of seasons)
    q.push(db.prepare("INSERT INTO usual_prices (product_id,season,price,retail) VALUES (?,?,?,?)").bind(id, se, pr.price, pr.retail));
  q.push(db.prepare("INSERT INTO routes (id,name) VALUES ('irving','Irving')"));
  b.stops.forEach((s, i) => {
    const st = s.store;
    q.push(db.prepare("INSERT INTO stores (num,name,addr,city,type,kind) VALUES (?,?,?,?,?,?)").bind(st.num, st.name, st.addr, st.city, st.type, st.kind));
    q.push(db.prepare("INSERT INTO route_stops (route_id,store_num,pos) VALUES ('irving',?,?)").bind(st.num, i + 1));
    for (const [id, pr] of Object.entries(s.prices)) for (const se of seasons)
      q.push(db.prepare("INSERT INTO prices (store_num,product_id,season,price,retail) VALUES (?,?,?,?,?)").bind(st.num, id, se, pr.price, pr.retail));
    for (const [id, n] of Object.entries(s.preset)) if (s.prices[id]) for (const se of seasons)
      q.push(db.prepare("INSERT INTO presets (store_num,product_id,season,qty) VALUES (?,?,?,?)").bind(st.num, id, se, n));
    if (s.lastDrop) q.push(db.prepare("INSERT INTO consign_start (store_num,invoice_no,date,qty) VALUES (?,?,?,?)").bind(st.num, s.lastDrop.invoiceNo, s.lastDrop.date, JSON.stringify(s.lastDrop.qty)));
  });
  return q;
}
