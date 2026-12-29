/**
 * FLOWERMAN office server (Cloudflare Worker + D1).
 *
 * Phones (header x-fm-key = PHONE_KEY):
 *   GET  /api/ping                       -> { ok, name }
 *   GET  /api/routes                     -> [{ id, name, stops }]
 *   GET  /api/route-bundle?route=&date=&device=  -> RouteBundle (everything for the day, works offline)
 *   POST /api/number-block { deviceId, driver } -> { start, end }
 *   POST /api/sync { deviceId, driver, items }  -> { accepted: string[] }
 * Office (login cookie):
 *   POST /api/login { password }, POST /api/logout, GET /api/office/...
 * Everything else is the office website (static files).
 */
import type { D1Database } from "@cloudflare/workers-types";
import { checkList, importList } from "./import";
import type { Invoice, MoneyCount, Product, RouteBundle, Season, StopPlan, StorePrice } from "../src/domain/types";

export interface Env {
  DB: D1Database;
  ASSETS: { fetch: (r: Request) => Promise<Response> };
  OFFICE_PASSWORD: string;
  PHONE_KEY: string;
  SESSION_SECRET?: string;
}

const FIRST_APP_INVOICE = 1_000_001;
const BLOCK_SIZE = 5000;
const SEASONS: Season[] = ["regular", "val", "mom"];

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, x-fm-key",
  "Access-Control-Max-Age": "86400",
};
const json = (data: unknown, status = 200, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...extra } });
const err = (msg: string, status = 400, extra: Record<string, string> = {}) => json({ error: msg }, status, extra);
class Bad extends Error { constructor(m: string, public status = 400) { super(m); } }

/* ---------- login ---------- */
const enc = new TextEncoder();
async function hmac(secret: string, msg: string) {
  const k = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", k, enc.encode(msg));
  return btoa(String.fromCharCode(...new Uint8Array(sig))).replace(/[+/=]/g, (c) => ({ "+": "-", "/": "_", "=": "" })[c]!);
}
const secretOf = (env: Env) => env.SESSION_SECRET || "fm-session:" + env.OFFICE_PASSWORD;
function same(a: string, b: string) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
async function makeSession(env: Env) {
  const exp = Date.now() + 30 * 864e5;
  return `${exp}.${await hmac(secretOf(env), "office:" + exp)}`;
}
async function isOffice(req: Request, env: Env) {
  const c = (req.headers.get("Cookie") ?? "").match(/(?:^|;\s*)fm_s=([^;]+)/)?.[1];
  if (!c) return false;
  const [exp, sig] = c.split(".");
  if (!exp || !sig || Number(exp) < Date.now()) return false;
  return same(sig, await hmac(secretOf(env), "office:" + exp));
}
const isPhone = (req: Request, env: Env) => !!env.PHONE_KEY && same(req.headers.get("x-fm-key") ?? "", env.PHONE_KEY);

/* ---------- helpers ---------- */
type Row = Record<string, any>;
const all = async (db: D1Database, sql: string, ...b: unknown[]) => ((await db.prepare(sql).bind(...b).all()).results ?? []) as Row[];
const one = async (db: D1Database, sql: string, ...b: unknown[]) => (await db.prepare(sql).bind(...b).first()) as Row | null;
const run = (db: D1Database, sql: string, ...b: unknown[]) => db.prepare(sql).bind(...b).run();

async function getSetting(db: D1Database, k: string, dflt: string) {
  return (await one(db, "SELECT v FROM settings WHERE k=?", k))?.v ?? dflt;
}
const setSetting = (db: D1Database, k: string, v: string) => run(db, "INSERT INTO settings (k,v) VALUES (?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v", k, v);

const isDate = (s: unknown): s is string => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s);
const int = (v: unknown, name: string, min = 0) => {
  const n = Number(v);
  if (!Number.isInteger(n) || n < min) throw new Bad(`${name} must be a whole number`);
  return n;
};
const centsOrNull = (v: unknown, name: string) => (v === null || v === undefined || v === "" ? null : int(v, name));

/* ---------- delivery days ---------- */
const weekday = (date: string) => new Date(date + "T12:00:00Z").getUTCDay();
/** A route runs on its weekdays (none set = every day) and on any extra date the office added. */
export async function runsOn(db: D1Database, route: Row, date: string) {
  const days = String(route.days ?? "").split(",").filter(Boolean).map(Number);
  if (days.length === 0 || days.includes(weekday(date))) return true;
  return !!(await one(db, "SELECT 1 FROM route_dates WHERE route_id=? AND date=?", route.id, date));
}

/* ---------- route bundle ---------- */
/** Every number of one real store: a store visited on two routes has two numbers. */
const SAME = "(SELECT o.num FROM stores s JOIN stores o ON COALESCE(o.same_as,o.num)=COALESCE(s.same_as,s.num) WHERE s.num=?)";
/** Rt.2 before Rt.10. */
const byName = (a: Row, b: Row) => String(a.name).localeCompare(String(b.name), "en", { numeric: true });
export async function buildBundle(db: D1Database, routeId: string, date: string): Promise<RouteBundle> {
  const route = await one(db, "SELECT * FROM routes WHERE id=?", routeId);
  if (!route) throw new Bad("No such route", 404);
  const season = (await getSetting(db, "season", "regular")) as Season;
  const prods = await all(db, "SELECT * FROM products WHERE active=1 ORDER BY sort, name");
  const products: Product[] = prods.map((p) => ({ id: p.id, name: p.name, ...(p.no_returns ? { noReturns: true } : {}) }));
  const stops = await all(db, "SELECT s.* FROM route_stops r JOIN stores s ON s.num=r.store_num WHERE r.route_id=? AND s.active=1 ORDER BY r.pos", routeId);
  const nums = stops.map((s) => s.num);
  const q = nums.map(() => "?").join(",") || "NULL";
  const prices = await all(db, `SELECT * FROM prices WHERE season=? AND store_num IN (${q})`, season, ...nums);
  const presets = await all(db, `SELECT * FROM presets WHERE season=? AND store_num IN (${q})`, season, ...nums);
  const active = new Set(products.map((p) => p.id));

  const plans: StopPlan[] = [];
  for (const s of stops) {
    const pr: Record<string, StorePrice> = {};
    for (const r of prices) if (r.store_num === s.num && active.has(r.product_id)) pr[r.product_id] = { price: r.price, retail: r.retail };
    const preset: Record<string, number> = {};
    for (const r of presets) if (r.store_num === s.num && pr[r.product_id]) preset[r.product_id] = r.qty;
    const plan: StopPlan = { store: { num: s.num, name: s.name, addr: s.addr, city: s.city, type: s.type, kind: s.kind }, prices: pr, preset };
    if (s.type === "consign") {
      // Flowers left at the store last time: the newest app delivery invoice, else the paper one entered in the office.
      const drop = await one(db, `SELECT body FROM invoices WHERE store_num IN ${SAME} AND kind='consign-drop' AND delivery_date<? ORDER BY delivery_date DESC, no DESC LIMIT 1`, s.num, date);
      if (drop) {
        const inv = JSON.parse(drop.body) as Invoice;
        const qty: Record<string, number> = {}, lp: Record<string, StorePrice> = {};
        for (const l of inv.lines) { qty[l.productId] = l.delivered; lp[l.productId] = { price: l.price, retail: l.retail }; }
        plan.lastDrop = { invoiceNo: inv.no, date: inv.deliveryDate, qty, prices: lp };
      } else {
        const st = await one(db, `SELECT * FROM consign_start WHERE store_num IN ${SAME} ORDER BY date DESC LIMIT 1`, s.num);
        if (st) plan.lastDrop = { invoiceNo: st.invoice_no, date: st.date, qty: JSON.parse(st.qty), prices: pr };
      }
    }
    plans.push(plan);
  }
  return { id: `${routeId}:${date}`, route: route.name, date, season, downloadedAt: new Date().toISOString(), products, stops: plans };
}

/* ---------- sync from phones ---------- */
type OutItem = { kind: "invoice" | "count"; key: string; body: unknown };

export async function saveInvoice(db: D1Database, inv: Invoice, now: string) {
  if (!inv?.key || !inv.no || !Array.isArray(inv.lines) || typeof inv.version !== "number") throw new Bad("bad invoice");
  if (inv.bundleId?.endsWith(":sample")) return; // practice receipts never count
  const cur = await one(db, "SELECT version FROM invoices WHERE key=?", inv.key);
  if (cur && cur.version >= inv.version) return; // already have this or a newer version
  const stmts = [
    db.prepare(`INSERT INTO invoices (key,no,kind,store_num,route,season,delivery_date,visit_date,version,due,paid,method,driver,device_id,body,received_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(key) DO UPDATE SET version=excluded.version, due=excluded.due, paid=excluded.paid, method=excluded.method,
        delivery_date=excluded.delivery_date, visit_date=excluded.visit_date, body=excluded.body, received_at=excluded.received_at, driver=excluded.driver`)
      .bind(inv.key, inv.no, inv.kind, inv.store.num, inv.route, inv.season, inv.deliveryDate, inv.visitDate, inv.version,
        inv.totals.due, inv.payment?.paid ?? null, inv.payment?.method ?? null, inv.driver ?? "", inv.deviceId ?? "", JSON.stringify(inv), now),
    // Corrected lines replace the old ones for reports; the old version stays in the invoice's history.
    db.prepare("DELETE FROM invoice_lines WHERE invoice_key=?").bind(inv.key),
    ...inv.lines.map((l) =>
      db.prepare(`INSERT INTO invoice_lines (invoice_key,product_id,kind,store_num,route,season,delivery_date,visit_date,name,price,retail,delivered,returned,last_delivered,sold)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
        .bind(inv.key, l.productId, inv.kind, inv.store.num, inv.route, inv.season, inv.deliveryDate, inv.visitDate, l.name, l.price, l.retail,
          l.delivered, l.returned, l.lastDelivered ?? null, l.sold ?? null)),
  ];
  await db.batch(stmts as any);
}

export async function saveCount(db: D1Database, c: MoneyCount, driver: string, now: string) {
  if (!c?.bundleId || !Array.isArray(c.versions)) throw new Bad("bad count");
  if (c.bundleId.endsWith(":sample")) return;
  const cur = await one(db, "SELECT versions FROM money_counts WHERE bundle_id=?", c.bundleId);
  if (cur && cur.versions >= c.versions.length) return;
  const [routeId, date] = [c.bundleId.slice(0, c.bundleId.lastIndexOf(":")), c.bundleId.slice(c.bundleId.lastIndexOf(":") + 1)];
  const route = (await one(db, "SELECT name FROM routes WHERE id=?", routeId))?.name ?? routeId;
  await run(db, `INSERT INTO money_counts (bundle_id,route,date,versions,driver,body,received_at) VALUES (?,?,?,?,?,?,?)
    ON CONFLICT(bundle_id) DO UPDATE SET versions=excluded.versions, body=excluded.body, driver=excluded.driver, received_at=excluded.received_at`,
    c.bundleId, route, date, c.versions.length, driver, JSON.stringify(c), now);
}

async function sync(db: D1Database, body: any) {
  const items: OutItem[] = Array.isArray(body?.items) ? body.items : [];
  const now = new Date().toISOString();
  const accepted: string[] = [];
  for (const it of items) {
    try {
      if (it.kind === "invoice") await saveInvoice(db, it.body as Invoice, now);
      else if (it.kind === "count") await saveCount(db, it.body as MoneyCount, String(body.driver ?? ""), now);
      else continue;
      accepted.push(it.key);
    } catch (e) {
      console.error("sync item failed", it.key, e);
    }
  }
  if (body?.deviceId) await touchDevice(db, String(body.deviceId), String(body.driver ?? ""));
  return { accepted };
}

async function touchDevice(db: D1Database, id: string, driver: string) {
  await run(db, `INSERT INTO devices (device_id, driver, last_seen) VALUES (?,?,?)
    ON CONFLICT(device_id) DO UPDATE SET last_seen=excluded.last_seen, driver=CASE WHEN excluded.driver<>'' THEN excluded.driver ELSE devices.driver END`,
    id, driver, new Date().toISOString());
}

/** Each phone gets its own block of invoice numbers, so two phones can never print the same number. */
export async function numberBlock(db: D1Database, deviceId: string, driver: string) {
  if (!deviceId) throw new Bad("deviceId needed");
  const next = Number(await getSetting(db, "next_block", String(FIRST_APP_INVOICE)));
  const start = next, end = next + BLOCK_SIZE - 1;
  await setSetting(db, "next_block", String(end + 1));
  await touchDevice(db, deviceId, driver);
  await run(db, "UPDATE devices SET block_start=?, block_end=? WHERE device_id=?", start, end, deviceId);
  return { start, end };
}

/* ---------- office ---------- */
async function officeAll(db: D1Database, env: Env) {
  const [products, usual, stores, prices, presets, routes, stops, starts, extra, devices] = await Promise.all([
    all(db, "SELECT * FROM products ORDER BY sort, name"),
    all(db, "SELECT * FROM usual_prices"),
    all(db, "SELECT * FROM stores ORDER BY num"),
    all(db, "SELECT * FROM prices"),
    all(db, "SELECT * FROM presets"),
    all(db, "SELECT * FROM routes ORDER BY name"),
    all(db, "SELECT * FROM route_stops ORDER BY route_id, pos"),
    all(db, "SELECT * FROM consign_start"),
    all(db, "SELECT * FROM route_dates WHERE date >= date('now','-1 day') ORDER BY date"),
    all(db, "SELECT * FROM devices ORDER BY last_seen DESC"),
  ]);
  return {
    season: await getSetting(db, "season", "regular"),
    nextBlock: Number(await getSetting(db, "next_block", String(FIRST_APP_INVOICE))),
    phoneKey: env.PHONE_KEY,
    products, usual, stores, prices, presets, devices,
    routes: routes.sort(byName).map((r) => ({
      ...r,
      days: String(r.days ?? "").split(",").filter(Boolean).map(Number),
      extraDates: extra.filter((e) => e.route_id === r.id).map((e) => e.date),
      stops: stops.filter((s) => s.route_id === r.id).map((s) => s.store_num),
    })),
    consignStart: starts.map((s) => ({ ...s, qty: JSON.parse(s.qty) })),
  };
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 30) || "x";

async function officeWrite(db: D1Database, what: string, b: any) {
  switch (what) {
    case "season": {
      if (!SEASONS.includes(b.season)) throw new Bad("unknown preset set");
      return setSetting(db, "season", b.season);
    }
    case "product": {
      const name = String(b.name ?? "").trim();
      if (!name) throw new Bad("Enter the product name.");
      let id = b.id as string | undefined;
      if (!id) {
        id = slug(name);
        while (await one(db, "SELECT 1 FROM products WHERE id=?", id)) id += "-2";
        const sort = ((await one(db, "SELECT MAX(sort) m FROM products"))?.m ?? 0) + 1;
        await run(db, "INSERT INTO products (id,name,no_returns,cost_to_make,sort) VALUES (?,?,?,?,?)", id, name, b.noReturns ? 1 : 0, centsOrNull(b.costToMake, "Cost to make"), sort);
      } else {
        await run(db, "UPDATE products SET name=?, no_returns=?, cost_to_make=?, active=? WHERE id=?", name, b.noReturns ? 1 : 0, centsOrNull(b.costToMake, "Cost to make"), b.active === false ? 0 : 1, id);
      }
      return { id };
    }
    case "usual": {
      if (!SEASONS.includes(b.season)) throw new Bad("unknown preset set");
      const seasons: Season[] = b.allSets ? SEASONS : [b.season];
      for (const s of seasons)
        await run(db, "INSERT INTO usual_prices (product_id,season,price,retail) VALUES (?,?,?,?) ON CONFLICT(product_id,season) DO UPDATE SET price=excluded.price, retail=excluded.retail",
          b.productId, s, int(b.price, "Price"), centsOrNull(b.retail, "Retail"));
      return;
    }
    case "store": {
      const name = String(b.name ?? "").trim().toUpperCase();
      if (!name) throw new Bad("Enter the store name.");
      const type = b.type === "consign" ? "consign" : "cash", kind = b.kind === "salon" ? "salon" : "gas";
      if (b.num) {
        await run(db, "UPDATE stores SET name=?, addr=?, city=?, type=?, kind=?, active=? WHERE num=?", name, String(b.addr ?? ""), String(b.city ?? ""), type, kind, b.active === false ? 0 : 1, int(b.num, "Store #", 1));
        return { num: b.num };
      }
      // Store # is given automatically (next number) and never edited.
      const num = ((await one(db, "SELECT MAX(num) m FROM stores"))?.m ?? 0) + 1;
      await run(db, "INSERT INTO stores (num,name,addr,city,type,kind) VALUES (?,?,?,?,?,?)", num, name, String(b.addr ?? ""), String(b.city ?? ""), type, kind);
      // Start with the usual prices of every set for the products it carries.
      const usual = await all(db, "SELECT * FROM usual_prices");
      const carry: string[] = Array.isArray(b.products) ? b.products : [];
      for (const u of usual) if (carry.includes(u.product_id))
        await run(db, "INSERT OR IGNORE INTO prices (store_num,product_id,season,price,retail) VALUES (?,?,?,?,?)", num, u.product_id, u.season, u.price, u.retail);
      if (b.routeId) {
        const pos = ((await one(db, "SELECT MAX(pos) m FROM route_stops WHERE route_id=?", b.routeId))?.m ?? 0) + 1;
        await run(db, "INSERT OR IGNORE INTO route_stops (route_id,store_num,pos) VALUES (?,?,?)", b.routeId, num, pos);
      }
      return { num };
    }
    case "price": {
      const num = int(b.storeNum, "Store #", 1);
      if (b.carried === false) {
        await run(db, "DELETE FROM prices WHERE store_num=? AND product_id=?", num, b.productId);
        await run(db, "DELETE FROM presets WHERE store_num=? AND product_id=?", num, b.productId);
        return;
      }
      const seasons: Season[] = b.allSets ? SEASONS : [b.season];
      for (const s of seasons) {
        if (!SEASONS.includes(s)) throw new Bad("unknown preset set");
        await run(db, "INSERT INTO prices (store_num,product_id,season,price,retail) VALUES (?,?,?,?,?) ON CONFLICT(store_num,product_id,season) DO UPDATE SET price=excluded.price, retail=excluded.retail",
          num, b.productId, s, int(b.price, "Price"), centsOrNull(b.retail, "Retail"));
      }
      return;
    }
    case "preset": {
      if (!SEASONS.includes(b.season)) throw new Bad("unknown preset set");
      await run(db, "INSERT INTO presets (store_num,product_id,season,qty) VALUES (?,?,?,?) ON CONFLICT(store_num,product_id,season) DO UPDATE SET qty=excluded.qty",
        int(b.storeNum, "Store #", 1), b.productId, b.season, int(b.qty, "Quantity"));
      return;
    }
    case "route": {
      const name = String(b.name ?? "").trim();
      if (!name) throw new Bad("Enter the route name.");
      if (b.remove) { await run(db, "DELETE FROM route_stops WHERE route_id=?", b.id); await run(db, "DELETE FROM route_dates WHERE route_id=?", b.id); await run(db, "DELETE FROM routes WHERE id=?", b.id); return; }
      if (b.id) { await run(db, "UPDATE routes SET name=? WHERE id=?", name, b.id); return { id: b.id }; }
      let id = slug(name);
      while (await one(db, "SELECT 1 FROM routes WHERE id=?", id)) id += "-2";
      await run(db, "INSERT INTO routes (id,name) VALUES (?,?)", id, name);
      return { id };
    }
    case "route-days": {
      const days: number[] = (b.days ?? []).map((n: unknown) => int(n, "Day")).filter((n: number) => n <= 6);
      await run(db, "UPDATE routes SET days=? WHERE id=?", [...new Set(days)].sort().join(","), b.routeId);
      return;
    }
    case "route-date": {
      if (!isDate(b.date)) throw new Bad("Pick a date.");
      if (b.remove) return run(db, "DELETE FROM route_dates WHERE route_id=? AND date=?", b.routeId, b.date);
      await run(db, "INSERT OR IGNORE INTO route_dates (route_id,date) VALUES (?,?)", b.routeId, b.date);
      return;
    }
    case "stops": {
      const nums: number[] = (b.stops ?? []).map((n: unknown) => int(n, "Store #", 1));
      await db.batch([
        db.prepare("DELETE FROM route_stops WHERE route_id=?").bind(b.routeId),
        // a store is on one route only
        ...nums.map((n) => db.prepare("DELETE FROM route_stops WHERE store_num=?").bind(n)),
        ...nums.map((n, i) => db.prepare("INSERT INTO route_stops (route_id,store_num,pos) VALUES (?,?,?)").bind(b.routeId, n, i + 1)),
      ] as any);
      return;
    }
    case "consign-start": {
      const num = int(b.storeNum, "Store #", 1);
      if (b.clear) return run(db, "DELETE FROM consign_start WHERE store_num=?", num);
      if (!isDate(b.date)) throw new Bad("Enter the date of the paper invoice.");
      const no = String(b.invoiceNo ?? "").trim();
      if (!no) throw new Bad("Enter the paper invoice number.");
      await run(db, "INSERT INTO consign_start (store_num,invoice_no,date,qty) VALUES (?,?,?,?) ON CONFLICT(store_num) DO UPDATE SET invoice_no=excluded.invoice_no, date=excluded.date, qty=excluded.qty",
        num, no, b.date, JSON.stringify(b.qty ?? {}));
      return;
    }
    case "device": {
      await run(db, "UPDATE devices SET route_id=? WHERE device_id=?", b.routeId || null, b.deviceId);
      return;
    }
    case "import": {
      const bad = checkList(b.list);
      if (bad) throw new Bad(bad);
      return importList(db, b.list, b.removeOthers === true);
    }
    case "sample": {
      const n = (await one(db, "SELECT COUNT(*) c FROM stores"))?.c ?? 0;
      if (n > 0) throw new Bad("There are stores already, so the sample was not loaded.");
      const { sampleSetup } = await import("./sample-setup");
      await db.batch(sampleSetup(db) as any);
      return;
    }
  }
  throw new Bad("unknown action", 404);
}

/* ---------- router ---------- */
export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    const p = url.pathname;
    if (!p.startsWith("/api/")) return env.ASSETS.fetch(req);
    const db = env.DB;
    try {
      // Phone endpoints (the Android app calls from another origin, so they allow CORS).
      if (["/api/ping", "/api/routes", "/api/route-bundle", "/api/number-block", "/api/sync"].includes(p)) {
        if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
        if (!isPhone(req, env)) return err("Wrong phone code. Check it in the office under Phones.", 401, CORS);
        if (p === "/api/ping") return json({ ok: true, name: "FLOWERMAN office" }, 200, CORS);
        if (p === "/api/routes") {
          const date = url.searchParams.get("date");
          let rs = await all(db, "SELECT r.id, r.name, r.days, COUNT(s.store_num) stops FROM routes r LEFT JOIN route_stops s ON s.route_id=r.id GROUP BY r.id ORDER BY r.name");
          // Only the routes delivered on the phone's date, so nobody opens another day's delivery by mistake.
          if (isDate(date)) { const keep: Row[] = []; for (const r of rs) if (await runsOn(db, r, date)) keep.push(r); rs = keep; }
          rs = rs.sort(byName).map(({ days: _d, ...r }) => r);
          // A phone the office tied to one route only sees that route.
          const dev = url.searchParams.get("device");
          const mine = dev ? (await one(db, "SELECT route_id FROM devices WHERE device_id=?", dev))?.route_id : null;
          if (mine && rs.some((r) => r.id === mine)) return json(rs.filter((r) => r.id === mine), 200, CORS);
          return json(rs, 200, CORS);
        }
        if (p === "/api/route-bundle") {
          const date = url.searchParams.get("date") ?? "";
          if (!isDate(date)) throw new Bad("date needed");
          let route = url.searchParams.get("route");
          const dev = url.searchParams.get("device");
          if (!route && dev) route = (await one(db, "SELECT route_id FROM devices WHERE device_id=?", dev))?.route_id ?? null;
          if (!route) route = (await one(db, "SELECT id FROM routes ORDER BY name LIMIT 1"))?.id ?? null;
          if (!route) throw new Bad("The office has no routes yet.", 404);
          const rt = await one(db, "SELECT * FROM routes WHERE id=?", route);
          if (rt && !(await runsOn(db, rt, date))) throw new Bad(`The ${rt.name} route isn't delivered on this day. The office can add it as an extra day.`, 403);
          if (dev) await touchDevice(db, dev, "");
          return json(await buildBundle(db, route, date), 200, CORS);
        }
        const body = await req.json().catch(() => null);
        if (p === "/api/number-block") return json(await numberBlock(db, String((body as any)?.deviceId ?? ""), String((body as any)?.driver ?? "")), 200, CORS);
        if (p === "/api/sync") return json(await sync(db, body), 200, CORS);
      }

      if (p === "/api/login" && req.method === "POST") {
        const b = (await req.json().catch(() => ({}))) as any;
        if (!env.OFFICE_PASSWORD || !same(String(b.password ?? ""), env.OFFICE_PASSWORD)) return err("Wrong password.", 401);
        return json({ ok: true }, 200, { "Set-Cookie": `fm_s=${await makeSession(env)}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${30 * 86400}` });
      }
      if (p === "/api/logout") return json({ ok: true }, 200, { "Set-Cookie": "fm_s=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0" });

      if (p.startsWith("/api/office/")) {
        if (!(await isOffice(req, env))) return err("Please log in.", 401);
        const what = p.slice("/api/office/".length);
        if (req.method === "POST") return json((await officeWrite(db, what, await req.json())) ?? { ok: true });
        if (what === "all") return json(await officeAll(db, env));
        if (what === "invoices") {
          const from = url.searchParams.get("from"), to = url.searchParams.get("to");
          if (!isDate(from) || !isDate(to)) throw new Bad("from/to needed");
          const rows = await all(db, "SELECT body FROM invoices WHERE visit_date BETWEEN ? AND ? ORDER BY visit_date, no", from, to);
          return json(rows.map((r) => JSON.parse(r.body)));
        }
        if (what === "lines") {
          const from = url.searchParams.get("from"), to = url.searchParams.get("to");
          if (!isDate(from) || !isDate(to)) throw new Bad("from/to needed");
          return json(await all(db, "SELECT * FROM invoice_lines WHERE visit_date BETWEEN ? AND ?", from, to));
        }
        if (what === "dates") return json((await all(db, "SELECT DISTINCT visit_date d FROM invoices ORDER BY d DESC LIMIT 200")).map((r) => r.d));
        if (what === "counts") {
          const from = url.searchParams.get("from"), to = url.searchParams.get("to");
          if (!isDate(from) || !isDate(to)) throw new Bad("from/to needed");
          const rows = await all(db, "SELECT * FROM money_counts WHERE date BETWEEN ? AND ? ORDER BY date", from, to);
          return json(rows.map((r) => ({ route: r.route, date: r.date, driver: r.driver, ...JSON.parse(r.body) })));
        }
        if (what === "bundle") {
          const date = url.searchParams.get("date"), route = url.searchParams.get("route");
          if (!isDate(date) || !route) throw new Bad("route/date needed");
          return json(await buildBundle(db, route, date));
        }
        if (what === "me") return json({ ok: true });
      }
      return err("Not found", 404);
    } catch (e) {
      if (e instanceof Bad) return err(e.message, e.status, p.startsWith("/api/office") ? {} : CORS);
      console.error(e);
      return err("Something went wrong on the server.", 500, CORS);
    }
  },
};
