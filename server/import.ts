/** Loads the whole store list at once: all of it is saved, or none of it. */
import type { D1Database } from "@cloudflare/workers-types";
import type { StoreList } from "../src/domain/storeList";
import { nameKey } from "../src/domain/storeList";

type Row = Record<string, any>;
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 30) || "x";
const okInt = (n: unknown, min = 0) => Number.isInteger(n) && (n as number) >= min;

/** Same name keeps its id (so route days and past sales stay attached); a new name gets a new id. */
function giveIds(names: string[], have: Row[]) {
  const ids = new Map(have.map((r) => [nameKey(r.name), r.id as string]));
  const used = new Set(have.map((r) => r.id as string));
  for (const n of names) if (!ids.has(nameKey(n))) {
    let id = slug(n);
    while (used.has(id)) id += "-2";
    used.add(id); ids.set(nameKey(n), id);
  }
  return (n: string) => ids.get(nameKey(n))!;
}

export function checkList(l: StoreList): string | null {
  if (!Array.isArray(l?.products) || !Array.isArray(l?.stores) || !l.products.length || !l.stores.length) return "The list is empty.";
  for (const p of l.products) if (!p.name?.trim() || !okInt(p.price) || (p.retail !== null && !okInt(p.retail))) return "A product has no name or a wrong price.";
  const known = new Set(l.products.map((p) => nameKey(p.name)));
  const nums = new Set<number>();
  for (const s of l.stores) {
    if (!okInt(s.num, 1) || nums.has(s.num)) return `Store number ${s.num} is wrong or used twice.`;
    nums.add(s.num);
    if (!s.name?.trim() || !s.route?.trim() || !okInt(s.stop, 1)) return `Store #${s.num} needs a name, a route and a stop.`;
    if (!["cash", "consign"].includes(s.type) || !["gas", "salon"].includes(s.kind)) return `Store #${s.num} has a wrong type.`;
    for (const [n, q] of Object.entries(s.qty ?? {})) if (!known.has(nameKey(n)) || !okInt(q)) return `Store #${s.num} has a wrong amount for ${n}.`;
  }
  return null;
}

export async function importList(db: D1Database, l: StoreList, removeOthers: boolean) {
  const rows = async (sql: string) => ((await db.prepare(sql).all()).results ?? []) as Row[];
  const productId = giveIds(l.products.map((p) => p.name), await rows("SELECT id, name FROM products"));
  const oldRoutes = await rows("SELECT id, name FROM routes");
  const routeId = giveIds(l.stores.map((s) => s.route), oldRoutes);
  const oldStores = new Map((await rows("SELECT num, name FROM stores")).map((s) => [s.num as number, s.name as string]));

  const products = l.products.map((p, i) => ({ id: productId(p.name), name: p.name.trim(), price: p.price, retail: p.retail, sort: i + 1, nr: p.noReturns ? 1 : 0 }));
  const stores = l.stores.map((s) => ({ num: s.num, name: s.name.trim().toUpperCase(), addr: s.addr, city: s.city, type: s.type, kind: s.kind, same: s.sameAs }));
  const routes = [...new Map(l.stores.map((s) => [routeId(s.route), s.route.trim()]))].map(([id, name]) => ({ id, name }));
  const stops = l.stores.map((s) => ({ r: routeId(s.route), n: s.num, p: s.stop }));
  const lines = l.stores.flatMap((s) => Object.entries(s.qty).map(([n, q]) => { const p = products.find((x) => x.id === productId(n))!; return { n: s.num, p: p.id, price: p.price, retail: p.retail, q }; }));
  // A number that belonged to a different store: its old "flowers there now" must not carry over.
  const reused = stores.filter((s) => oldStores.has(s.num) && nameKey(oldStores.get(s.num)!) !== nameKey(s.name)).map((s) => s.num);

  const each = (sql: string, data: unknown) => db.prepare(sql).bind(JSON.stringify(data));
  const f = (...k: string[]) => k.map((x) => `value->>'$.${x}'`).join(",");
  const seasons = "(SELECT 'regular' se UNION ALL SELECT 'val' UNION ALL SELECT 'mom')";
  const nums = stores.map((s) => s.num), rids = routes.map((r) => r.id);
  const listed = "(SELECT value FROM json_each(?))";
  await db.batch([
    each(`INSERT INTO products (id,name,sort,no_returns) SELECT ${f("id", "name", "sort", "nr")} FROM json_each(?) WHERE true ON CONFLICT(id) DO UPDATE SET name=excluded.name, sort=excluded.sort, no_returns=excluded.no_returns, active=1`, products),
    each(`INSERT INTO usual_prices (product_id,season,price,retail) SELECT value->>'$.id', se, ${f("price", "retail")} FROM json_each(?), ${seasons} WHERE true
      ON CONFLICT(product_id,season) DO UPDATE SET price=excluded.price, retail=excluded.retail`, products),
    each(`INSERT INTO stores (num,name,addr,city,type,kind,same_as) SELECT ${f("num", "name", "addr", "city", "type", "kind", "same")} FROM json_each(?) WHERE true
      ON CONFLICT(num) DO UPDATE SET name=excluded.name, addr=excluded.addr, city=excluded.city, type=excluded.type, kind=excluded.kind, same_as=excluded.same_as, active=1`, stores),
    each(`DELETE FROM consign_start WHERE store_num IN ${listed}`, reused),
    each(`DELETE FROM prices WHERE store_num IN ${listed}`, nums),
    each(`DELETE FROM presets WHERE store_num IN ${listed}`, nums),
    // Prices go into every set; amounts only into the regular week, since holiday amounts aren't in the list.
    each(`INSERT INTO prices (store_num,product_id,season,price,retail) SELECT ${f("n", "p")}, se, ${f("price", "retail")} FROM json_each(?), ${seasons}`, lines),
    each(`INSERT INTO presets (store_num,product_id,season,qty) SELECT ${f("n", "p")}, 'regular', value->>'$.q' FROM json_each(?)`, lines),
    each(`INSERT INTO routes (id,name) SELECT ${f("id", "name")} FROM json_each(?) WHERE true ON CONFLICT(id) DO UPDATE SET name=excluded.name`, routes),
    each(`DELETE FROM route_stops WHERE store_num IN ${listed}`, nums),
    each(`DELETE FROM route_stops WHERE route_id IN ${listed}`, rids),
    each(`INSERT INTO route_stops (route_id,store_num,pos) SELECT ${f("r", "n", "p")} FROM json_each(?)`, stops),
    ...(removeOthers ? [
      each(`UPDATE stores SET active=0 WHERE num NOT IN ${listed}`, nums),
      each(`UPDATE products SET active=0 WHERE id NOT IN ${listed}`, products.map((p) => p.id)),
      each(`DELETE FROM route_stops WHERE route_id NOT IN ${listed}`, rids),
      each(`DELETE FROM route_dates WHERE route_id NOT IN ${listed}`, rids),
      each(`UPDATE devices SET route_id=NULL WHERE route_id NOT IN ${listed}`, rids),
      each(`DELETE FROM routes WHERE id NOT IN ${listed}`, rids),
    ] : []),
  ] as any);
  return { stores: stores.length, routes: routes.length, products: products.length };
}
