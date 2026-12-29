/**
 * FLOWERMAN office website: routes, stores, products & prices, invoices from the phones,
 * money counts, sales, and the phones themselves. Talks to server/worker.ts.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Invoice, MoneyCount, RouteBundle, Season } from "../domain/types";
import { money, parseMoney, todayISO, usDate } from "../domain/money";
import { countedCash, freshVisit, makeInvoices } from "../domain/invoice";
import { receiptLines } from "../print/receipt";
import { ReceiptView } from "../ui/bits";
import { nameKey, readStoreList, type StoreList } from "../domain/storeList";
import { readXlsx } from "./xlsx";

/* ---------- data from the server ---------- */
type Product = { id: string; name: string; no_returns: number; cost_to_make: number | null; sort: number; active: number };
type Usual = { product_id: string; season: Season; price: number; retail: number | null };
type Store = { num: number; name: string; addr: string; city: string; type: "cash" | "consign"; kind: "gas" | "salon"; active: number; same_as: number | null };
type Price = { store_num: number; product_id: string; season: Season; price: number; retail: number | null };
type Preset = { store_num: number; product_id: string; season: Season; qty: number };
type Route = { id: string; name: string; stops: number[]; days: number[]; extraDates: string[] };
type Device = { device_id: string; driver: string; route_id: string | null; block_start: number | null; block_end: number | null; last_seen: string | null };
type ConsignStart = { store_num: number; invoice_no: string; date: string; qty: Record<string, number> };
type All = {
  season: Season; nextBlock: number; phoneKey: string;
  products: Product[]; usual: Usual[]; stores: Store[]; prices: Price[]; presets: Preset[];
  routes: Route[]; devices: Device[]; consignStart: ConsignStart[];
};
type Line = { invoice_key: string; product_id: string; kind: Invoice["kind"]; store_num: number; delivery_date: string; visit_date: string; name: string; price: number; delivered: number; returned: number; sold: number | null };

class LoginNeeded extends Error {}
async function api<T = unknown>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, body === undefined ? {} : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  if (res.status === 401 && path.startsWith("/api/office")) throw new LoginNeeded();
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as { error?: string }).error ?? "Something went wrong (" + res.status + ")");
  return data as T;
}

const SEASON_NAME: Record<Season, string> = { regular: "Regular week", val: "Valentine's Day", mom: "Mother's Day" };
const addDays = (iso: string, n: number) => { const d = new Date(iso + "T12:00:00"); d.setDate(d.getDate() + n); return todayISO(d); };
const typeLabel = (s: Pick<Store, "type" | "kind">) => (s.kind === "salon" ? "Nail salon" : s.type === "consign" ? "Consignment" : "Cash");
const centsStr = (c: number | null | undefined) => (c === null || c === undefined ? "" : (c / 100).toFixed(2));

/* ---------- small pieces ---------- */

/** Saves by itself a moment after typing stops. No Save button to forget. */
function AutoInput({ value, onSave, kind = "text", placeholder, width, label }: {
  value: string; onSave: (v: string) => Promise<void>; kind?: "text" | "money" | "int"; placeholder?: string; width?: number; label?: string;
}) {
  const [v, setV] = useState(value);
  const [state, setState] = useState<"" | "saving" | "saved" | "bad">("");
  const [msg, setMsg] = useState("");
  const t = useRef<number>(0);
  const last = useRef(value);
  useEffect(() => { if (value !== last.current) { setV(value); last.current = value; } }, [value]);
  const valid = (s: string) => kind === "money" ? s.trim() === "" || parseMoney(s) !== null : kind === "int" ? /^\d*$/.test(s.trim()) : true;
  const commit = async (s: string) => {
    if (s === last.current) return;
    if (!valid(s)) { setState("bad"); setMsg(kind === "money" ? "Use an amount like 2.79" : "Whole number"); return; }
    setState("saving");
    try { await onSave(s); last.current = s; setState("saved"); setMsg(""); }
    catch (e) { setState("bad"); setMsg((e as Error).message); }
  };
  return (
    <span className={"auto " + state} title={msg}>
      {kind === "money" && <i>$</i>}
      <input aria-label={label} value={v} placeholder={placeholder} style={width ? { width } : undefined} inputMode={kind === "text" ? undefined : kind === "money" ? "decimal" : "numeric"}
        onChange={(e) => { const s = e.target.value; setV(s); setState(""); window.clearTimeout(t.current); t.current = window.setTimeout(() => void commit(s), 700); }}
        onBlur={() => { window.clearTimeout(t.current); void commit(v); }} />
      {state === "bad" && <em className="bad">{msg}</em>}
    </span>
  );
}

function Popup({ title, onClose, children, wide }: { title: string; onClose: () => void; children: React.ReactNode; wide?: boolean }) {
  useEffect(() => { const f = (e: KeyboardEvent) => e.key === "Escape" && onClose(); window.addEventListener("keydown", f); return () => window.removeEventListener("keydown", f); }, [onClose]);
  return (
    <div className="popwrap" onClick={onClose}>
      <div className={"pop" + (wide ? " wide" : "")} role="dialog" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <div className="pophead"><b>{title}</b><button className="x" onClick={onClose} aria-label="Close">✕</button></div>
        <div className="popbody">{children}</div>
      </div>
    </div>
  );
}

function Receipts({ invs, preview }: { invs: Invoice[]; preview?: boolean }) {
  return (
    <div className="receipts">
      {invs.map((inv) => (
        <div key={inv.key} className="rcol">
          <div className="rtitle">{inv.kind === "consign-settle" ? "Last week's invoice, settled" : inv.kind === "consign-drop" ? "Delivery invoice (store keeps it)" : "Invoice"}{preview ? " · PREVIEW" : ""}</div>
          <ReceiptView lines={receiptLines(inv)} />
        </div>
      ))}
    </div>
  );
}

/* ---------- login ---------- */
function Login({ onIn }: { onIn: () => void }) {
  const [pw, setPw] = useState("");
  const [e, setE] = useState("");
  return (
    <div className="login">
      <form onSubmit={async (ev) => { ev.preventDefault(); try { await api("/api/login", { password: pw }); onIn(); } catch (x) { setE((x as Error).message); } }}>
        <h1>FLOWERMAN <span>Office</span></h1>
        <label>Password<input type="password" autoFocus value={pw} onChange={(ev) => setPw(ev.target.value)} /></label>
        {e && <p className="bad">{e}</p>}
        <button className="btn">Log in</button>
      </form>
    </div>
  );
}

/* ---------- app ---------- */
type Tab = "routes" | "stores" | "products" | "invoices" | "money" | "sales" | "phones";
const TABS: [Tab, string][] = [["routes", "Routes"], ["stores", "Stores"], ["products", "Products & prices"], ["invoices", "Invoices"], ["money", "Money counts"], ["sales", "Sales & profit"], ["phones", "Phones"]];

export function Office() {
  const [data, setData] = useState<All | null>(null);
  const [login, setLogin] = useState(false);
  const [tab, setTab] = useState<Tab>(() => (location.hash.slice(1) as Tab) || "routes");
  const [err, setErr] = useState("");
  const load = useCallback(async () => {
    try { setData(await api<All>("/api/office/all")); setLogin(false); }
    catch (e) { if (e instanceof LoginNeeded) setLogin(true); else setErr((e as Error).message); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { location.hash = tab; }, [tab]);
  /** Every change goes through here: save, then reload everything (the office data is small). */
  const save = useCallback(async (what: string, body: unknown) => {
    try { const r = await api(`/api/office/${what}`, body); await load(); return r; }
    catch (e) { if (e instanceof LoginNeeded) setLogin(true); throw e; }
  }, [load]);

  if (login) return <Login onIn={load} />;
  if (!data) return <div className="loading">{err || "Loading…"}</div>;
  const season = data.season;
  return (
    <div className={"office" + (season !== "regular" ? " th-" + season : "")}>
      <header className="top">
        <div className="brand">FLOWERMAN <span>Office</span></div>
        <nav>{TABS.map(([k, l]) => <button key={k} className={tab === k ? "on" : ""} onClick={() => setTab(k)}>{l}</button>)}</nav>
        <label className="presetpick">Presets
          <select value={season} onChange={(e) => void save("season", { season: e.target.value })}>
            {(Object.keys(SEASON_NAME) as Season[]).map((s) => <option key={s} value={s}>{SEASON_NAME[s]}</option>)}
          </select>
        </label>
        <button className="logout" onClick={async () => { await api("/api/logout", {}); setLogin(true); }}>Log out</button>
      </header>
      {season !== "regular" && <div className="modebar">{SEASON_NAME[season]} mode: deliveries use the {SEASON_NAME[season]} quantities and prices. Switch back to Regular week afterwards.</div>}
      <main>
        {data.stores.length === 0 && tab !== "phones" && <FirstRun save={save} />}
        {tab === "routes" && <Routes d={data} save={save} />}
        {tab === "stores" && <Stores d={data} save={save} />}
        {tab === "products" && <Products d={data} save={save} />}
        {tab === "invoices" && <Invoices d={data} />}
        {tab === "money" && <Money />}
        {tab === "sales" && <Sales d={data} />}
        {tab === "phones" && <Phones d={data} save={save} />}
      </main>
    </div>
  );
}
type Save = (what: string, body: unknown) => Promise<unknown>;

function FirstRun({ save }: { save: Save }) {
  const [e, setE] = useState("");
  return (
    <div className="first">
      <b>The office is empty.</b> Add your products, stores and routes, or load the practice Irving route to try things out (you can't mix it with real stores later, so only do this on a test office).
      <button className="btn ghost" onClick={async () => { try { await save("sample", {}); } catch (x) { setE((x as Error).message); } }}>Load practice data</button>
      {e && <span className="bad">{e}</span>}
    </div>
  );
}

/* ---------- Routes ---------- */
function Routes({ d, save }: { d: All; save: Save }) {
  const [sel, setSel] = useState(d.routes[0]?.id ?? "");
  const [name, setName] = useState("");
  const [e, setE] = useState("");
  const [preview, setPreview] = useState<Invoice[] | null>(null);
  const route = d.routes.find((r) => r.id === sel) ?? d.routes[0];
  const store = (n: number) => d.stores.find((s) => s.num === n);
  const onRoute = new Set(d.routes.flatMap((r) => r.stops));
  const free = d.stores.filter((s) => s.active && !onRoute.has(s.num));
  const setStops = (stops: number[]) => save("stops", { routeId: route!.id, stops });
  const move = (i: number, j: number) => { const s = [...route!.stops]; [s[i], s[j]] = [s[j], s[i]]; void setStops(s); };
  const openPreview = async (num: number) => {
    const b = await api<RouteBundle>(`/api/office/bundle?route=${encodeURIComponent(route!.id)}&date=${todayISO()}`);
    const stop = b.stops.find((s) => s.store.num === num);
    if (!stop) return;
    const v = freshVisit(b.id, stop);
    setPreview(makeInvoices({ bundle: b, stop, visit: v, driver: "", deviceId: "office", now: new Date().toISOString(), invoiceNo: "NEXT", existing: {} }));
  };
  return (
    <div className="cols">
      <section className="card side">
        <h2>Routes</h2>
        {d.routes.map((r) => <button key={r.id} className={"rowbtn" + (r.id === route?.id ? " on" : "")} onClick={() => setSel(r.id)}><b>{r.name}</b><small>{r.stops.length} stops</small></button>)}
        <form className="inline" onSubmit={async (ev) => { ev.preventDefault(); try { const r = (await save("route", { name })) as { id: string }; setSel(r.id); setName(""); setE(""); } catch (x) { setE((x as Error).message); } }}>
          <input placeholder="New route name" value={name} onChange={(ev) => setName(ev.target.value)} /><button className="btn small">Add route</button>
        </form>
        {e && <p className="bad">{e}</p>}
      </section>
      {route && (
        <section className="card grow">
          <div className="cardhead">
            <h2><AutoInput label="Route name" value={route.name} onSave={async (v) => { await save("route", { id: route.id, name: v }); }} /></h2>
            {route.stops.length === 0 && <button className="link bad" onClick={() => void save("route", { id: route.id, name: route.name, remove: true })}>Delete route</button>}
          </div>
          <RouteDays r={route} save={save} />
          <p className="muted">Stop order the driver sees. Click a store to see its next invoice.</p>
          <table className="tbl">
            <thead><tr><th>#</th><th>Store</th><th>Type</th><th>Address</th><th className="r">Order</th></tr></thead>
            <tbody>
              {route.stops.map((n, i) => { const s = store(n); return (
                <tr key={n}>
                  <td>{i + 1}</td>
                  <td><button className="link" onClick={() => void openPreview(n)}>#{n} {s?.name}</button></td>
                  <td><span className={"tag " + (s?.kind === "salon" ? "salon" : s?.type)}>{s && typeLabel(s)}</span></td>
                  <td className="muted">{s?.addr}{s?.city ? ", " + s.city : ""}</td>
                  <td className="r nowrap">
                    <button className="mini" disabled={i === 0} onClick={() => move(i, i - 1)} aria-label="Move up">▲</button>
                    <button className="mini" disabled={i === route.stops.length - 1} onClick={() => move(i, i + 1)} aria-label="Move down">▼</button>
                    <button className="mini" onClick={() => void setStops(route.stops.filter((x) => x !== n))} aria-label="Take off route">✕</button>
                  </td>
                </tr>
              ); })}
            </tbody>
          </table>
          {free.length > 0 && (
            <label className="addto">Add a store to the end of this route
              <select value="" onChange={(e) => e.target.value && void setStops([...route.stops, Number(e.target.value)])}>
                <option value="">Pick a store…</option>
                {free.map((s) => <option key={s.num} value={s.num}>#{s.num} {s.name}</option>)}
              </select>
            </label>
          )}
        </section>
      )}
      {preview && (
        <Popup title={`Next invoice · #${preview[0].store.num} ${preview[0].store.name}`} onClose={() => setPreview(null)} wide={preview.length > 1}>
          <p className="note">Preview with the preset amounts ({SEASON_NAME[d.season]}). Returns and payment are counted at the stop.</p>
          <Receipts invs={preview} preview />
          <button className="btn ghost" onClick={() => window.print()}>Print</button>
        </Popup>
      )}
    </div>
  );
}

const DAY = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
/** Which days the phone shows this route, plus one-off extra dates (holiday week, a missed day). */
function RouteDays({ r, save }: { r: Route; save: Save }) {
  const [extra, setExtra] = useState(todayISO());
  const [e, setE] = useState("");
  const toggle = (d: number) => void save("route-days", { routeId: r.id, days: r.days.includes(d) ? r.days.filter((x) => x !== d) : [...r.days, d] });
  return (
    <div className="days">
      <div className="dayrow"><b>Delivery days</b>
        {DAY.map((n, i) => <button key={n} className={"day" + (r.days.includes(i) ? " on" : "")} aria-pressed={r.days.includes(i)} onClick={() => toggle(i)}>{n}</button>)}
      </div>
      <p className="tiny">{r.days.length ? `The driver's phone only shows this route on ${r.days.map((d) => DAY[d]).join(", ")}${r.extraDates.length ? " and the extra dates below" : ""}.` : "No days picked yet, so the phone shows this route every day."}</p>
      <div className="dayrow"><b>Extra date</b>
        <input type="date" value={extra} onChange={(ev) => setExtra(ev.target.value)} />
        <button className="btn small ghost" onClick={async () => { try { await save("route-date", { routeId: r.id, date: extra }); setE(""); } catch (x) { setE((x as Error).message); } }}>Add</button>
        {r.extraDates.map((d) => <span key={d} className="chip">{usDate(d)} <button aria-label={"Remove " + usDate(d)} onClick={() => void save("route-date", { routeId: r.id, date: d, remove: true })}>✕</button></span>)}
      </div>
      <p className="tiny">For a one-off delivery on another day, like a holiday week or a missed day made up.</p>
      {e && <p className="bad">{e}</p>}
    </div>
  );
}

/* ---------- Stores ---------- */
function Stores({ d, save }: { d: All; save: Save }) {
  const blank = { name: "", addr: "", city: "", type: "cash", kind: "gas", routeId: d.routes[0]?.id ?? "", products: d.products.filter((p) => p.active && !p.no_returns).map((p) => p.id) };
  const [ns, setNs] = useState(blank);
  const [msg, setMsg] = useState("");
  const [bad, setBad] = useState("");
  const [paper, setPaper] = useState<Store | null>(null);
  const [showOld, setShowOld] = useState(false);
  const routeOf = (n: number) => d.routes.find((r) => r.stops.includes(n));
  const nextNum = Math.max(0, ...d.stores.map((s) => s.num)) + 1;
  const list = d.stores.filter((s) => showOld || s.active);
  return (
    <>
      <LoadList d={d} save={save} />
      <section className="card">
        <h2>Add a store</h2>
        <div className="formgrid">
          <label>Store #<input value={nextNum} disabled /></label>
          <label>Name<input value={ns.name} onChange={(e) => setNs({ ...ns, name: e.target.value })} placeholder="TEXACO" /></label>
          <label>Address<input value={ns.addr} onChange={(e) => setNs({ ...ns, addr: e.target.value })} /></label>
          <label>City<input value={ns.city} onChange={(e) => setNs({ ...ns, city: e.target.value })} placeholder="Irving, TX" /></label>
          <label>Type<select value={ns.kind === "salon" ? "salon" : ns.type} onChange={(e) => {
            const v = e.target.value;
            setNs({ ...ns, type: v === "consign" ? "consign" : "cash", kind: v === "salon" ? "salon" : "gas", products: v === "salon" ? d.products.filter((p) => p.no_returns).map((p) => p.id) : blank.products });
          }}><option value="cash">Cash</option><option value="consign">Consignment</option><option value="salon">Nail salon</option></select></label>
          <label>Route<select value={ns.routeId} onChange={(e) => setNs({ ...ns, routeId: e.target.value })}><option value="">No route yet</option>{d.routes.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></label>
        </div>
        <div className="carry"><span>Carries (starts at the usual prices):</span>
          {d.products.filter((p) => p.active).map((p) => (
            <label key={p.id} className="chk"><input type="checkbox" checked={ns.products.includes(p.id)} onChange={(e) => setNs({ ...ns, products: e.target.checked ? [...ns.products, p.id] : ns.products.filter((x) => x !== p.id) })} />{p.name}</label>
          ))}
        </div>
        <button className="btn small" onClick={async () => {
          try { const r = (await save("store", ns)) as { num: number }; setMsg(`Added #${r.num} ${ns.name.toUpperCase()}${ns.routeId ? " as the last stop on " + d.routes.find((x) => x.id === ns.routeId)?.name : ""}. Set its prices and presets in Products & prices.`); setBad(""); setNs({ ...blank, routeId: ns.routeId }); }
          catch (e) { setBad((e as Error).message); setMsg(""); }
        }}>Add store</button>
        {msg && <p className="ok">{msg}</p>}{bad && <p className="bad">{bad}</p>}
      </section>
      <section className="card">
        <div className="cardhead"><h2>Stores ({d.stores.filter((s) => s.active).length})</h2><label className="chk"><input type="checkbox" checked={showOld} onChange={(e) => setShowOld(e.target.checked)} />Show removed stores</label></div>
        <table className="tbl">
          <thead><tr><th>#</th><th>Name</th><th>Address</th><th>City</th><th>Type</th><th>Route</th><th /></tr></thead>
          <tbody>
            {list.map((s) => {
              const upd = (patch: Partial<Store>) => save("store", { ...s, ...patch, active: (patch.active ?? s.active) ? true : false });
              return (
                <tr key={s.num} className={s.active ? "" : "gone"}>
                  <td>{s.num}{s.same_as && <small className="muted nowrap"><br />same as #{s.same_as}</small>}</td>
                  <td><AutoInput label="Name" value={s.name} onSave={async (v) => { await upd({ name: v }); }} /></td>
                  <td><AutoInput label="Address" value={s.addr} onSave={async (v) => { await upd({ addr: v }); }} /></td>
                  <td><AutoInput label="City" value={s.city} width={110} onSave={async (v) => { await upd({ city: v }); }} /></td>
                  <td><select value={s.kind === "salon" ? "salon" : s.type} onChange={(e) => { const v = e.target.value; void upd({ type: v === "consign" ? "consign" : "cash", kind: v === "salon" ? "salon" : "gas" }); }}>
                    <option value="cash">Cash</option><option value="consign">Consignment</option><option value="salon">Nail salon</option></select>
                    {s.type === "consign" && s.kind !== "salon" && <button className="link small" onClick={() => setPaper(s)}>Flowers there now</button>}
                  </td>
                  <td>{routeOf(s.num)?.name ?? <span className="muted">—</span>}</td>
                  <td>{s.active ? <button className="link bad small" onClick={() => void upd({ active: 0 })}>Remove</button> : <button className="link small" onClick={() => void upd({ active: 1 })}>Bring back</button>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>
      {paper && <PaperStart d={d} s={paper} save={save} onClose={() => setPaper(null)} />}
    </>
  );
}

/** Loads the store list spreadsheet: shows what will change first, then saves all of it at once. */
function LoadList({ d, save }: { d: All; save: Save }) {
  const [file, setFile] = useState("");
  const [list, setList] = useState<StoreList | null>(null);
  const [problems, setProblems] = useState<string[]>([]);
  const [others, setOthers] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState("");
  const pick = async (f: File | undefined) => {
    if (!f) return;
    setFile(f.name); setDone(""); setList(null); setOthers(false);
    try { const r = readStoreList(await readXlsx(await f.arrayBuffer())); setProblems(r.problems); setList(r.problems.length ? null : r.list); }
    catch (e) { setProblems([(e as Error).message]); }
  };
  const routes = list ? [...new Set(list.stores.map((s) => s.route))] : [];
  const nums = new Set(list?.stores.map((s) => s.num));
  const extra = list ? d.stores.filter((s) => s.active && !nums.has(s.num)) : [];
  const extraRoutes = list ? d.routes.filter((r) => !routes.some((n) => nameKey(n) === nameKey(r.name))) : [];
  const extraProducts = list ? d.products.filter((p) => p.active && !list.products.some((x) => nameKey(x.name) === nameKey(p.name))) : [];
  const renamed = list ? list.stores.flatMap((s) => { const o = d.stores.find((x) => x.num === s.num); return o && nameKey(o.name) !== nameKey(s.name) ? [`#${s.num} ${o.name} becomes ${s.name.toUpperCase()}`] : []; }) : [];
  const count = (t: string) => list!.stores.filter((s) => typeLabel(s) === t).length;
  const names = (a: string[]) => a.slice(0, 8).join(", ") + (a.length > 8 ? ` and ${a.length - 8} more` : "");
  return (
    <section className="card">
      <h2>Load a store list</h2>
      <p className="muted">Pick the store list spreadsheet. You'll see what's in it before anything is saved.</p>
      <label className="btn ghost filepick">Choose file<input type="file" accept=".xlsx" onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ""; }} /></label> {file && <span className="muted">{file}</span>}
      {problems.length > 0 && <div className="bad"><b>Nothing was loaded. Fix these in the file, then choose it again:</b><ul>{problems.slice(0, 20).map((p) => <li key={p}>{p}</li>)}</ul>{problems.length > 20 && `and ${problems.length - 20} more`}</div>}
      {list && (
        <div className="loadlist">
          <p><b>{list.stores.length} stores</b> on {routes.length} routes: {count("Cash")} cash, {count("Consignment")} consignment, {count("Nail salon")} nail salons.</p>
          <p><b>{list.products.length} products:</b> {list.products.map((p) => `${p.name} ${money(p.price)}${p.retail === null ? "" : ` (sticker ${money(p.retail)})`}`).join(", ")}</p>
          <p className="muted">These prices and regular-week amounts replace what the office has for these stores.</p>
          {renamed.length > 0 && <p className="note">Different name in the office now: {names(renamed)}</p>}
          {extra.length + extraRoutes.length + extraProducts.length > 0 && (
            <div className="note">Already in the office but not in this file: {[
              extra.length && `stores ${names(extra.map((s) => `#${s.num} ${s.name}`))}`,
              extraRoutes.length && `routes ${names(extraRoutes.map((r) => r.name))}`,
              extraProducts.length && `products ${names(extraProducts.map((p) => p.name))}`,
            ].filter(Boolean).join("; ")}.
              <label className="chk"><input type="checkbox" checked={others} onChange={(e) => setOthers(e.target.checked)} />Remove these (tick this if they're practice data)</label>
            </div>
          )}
          <button className="btn" disabled={busy} onClick={async () => {
            setBusy(true);
            try { const r = (await save("import", { list, removeOthers: others })) as { stores: number; routes: number }; setDone(`Loaded ${r.stores} stores on ${r.routes} routes.`); setList(null); }
            catch (e) { setProblems([(e as Error).message]); }
            finally { setBusy(false); }
          }}>{busy ? "Loading…" : `Load ${list.stores.length} stores`}</button>
        </div>
      )}
      {done && <p className="ok">{done}</p>}
    </section>
  );
}

/** Consignment stores that still hold flowers from the last PAPER invoice when the app starts. */
function PaperStart({ d, s, save, onClose }: { d: All; s: Store; save: Save; onClose: () => void }) {
  const cur = d.consignStart.find((c) => c.store_num === s.num);
  const carried = d.prices.filter((p) => p.store_num === s.num && p.season === d.season).map((p) => p.product_id);
  const [no, setNo] = useState(cur?.invoice_no ?? "");
  const [date, setDate] = useState(cur?.date ?? addDays(todayISO(), -7));
  const [qty, setQty] = useState<Record<string, string>>(Object.fromEntries(carried.map((id) => [id, String(cur?.qty[id] ?? "")])));
  const [e, setE] = useState("");
  return (
    <Popup title={`#${s.num} ${s.name}: flowers at the store from the paper invoice`} onClose={onClose}>
      <p className="muted">Only needed once, when this store starts with the app. At the first app visit the driver counts returns against these amounts and the store pays for what sold. After that the app's own delivery invoice is used.</p>
      <div className="formgrid">
        <label>Paper invoice #<input value={no} onChange={(ev) => setNo(ev.target.value)} placeholder="126197" /></label>
        <label>Delivered on<input type="date" value={date} onChange={(ev) => setDate(ev.target.value)} /></label>
      </div>
      <table className="tbl narrow"><tbody>
        {carried.map((id) => <tr key={id}><td>{d.products.find((p) => p.id === id)?.name}</td><td><input className="num" inputMode="numeric" value={qty[id]} onChange={(ev) => setQty({ ...qty, [id]: ev.target.value.replace(/\D/g, "") })} /></td></tr>)}
      </tbody></table>
      {e && <p className="bad">{e}</p>}
      <div className="btnrow">
        <button className="btn small" onClick={async () => { try { await save("consign-start", { storeNum: s.num, invoiceNo: no, date, qty: Object.fromEntries(Object.entries(qty).map(([k, v]) => [k, Number(v) || 0])) }); onClose(); } catch (x) { setE((x as Error).message); } }}>Save</button>
        {cur && <button className="btn ghost small" onClick={async () => { await save("consign-start", { storeNum: s.num, clear: true }); onClose(); }}>Clear</button>}
      </div>
    </Popup>
  );
}

/* ---------- Products & prices ---------- */
function Products({ d, save }: { d: All; save: Save }) {
  const season = d.season;
  const [np, setNp] = useState({ name: "", price: "", retail: "", noReturns: false });
  const [bad, setBad] = useState("");
  const [storeNum, setStoreNum] = useState(d.stores.find((s) => s.active)?.num ?? 0);
  const usual = (id: string) => d.usual.find((u) => u.product_id === id && u.season === season);
  const st = d.stores.find((s) => s.num === storeNum);
  const toCents = (v: string) => (v.trim() === "" ? null : parseMoney(v));
  return (
    <>
      <section className="card">
        <h2>Product list</h2>
        <p className="muted">Usual prices are what new stores start with, for the <b>{SEASON_NAME[season]}</b> set. "Cost to make" is your own cost; it never shows on invoices.</p>
        <table className="tbl">
          <thead><tr><th>Product</th><th>Retail sticker</th><th>Usual price</th><th>Cost to make</th><th>No returns</th><th /></tr></thead>
          <tbody>
            {d.products.map((p) => {
              const u = usual(p.id);
              const upd = (patch: Record<string, unknown>) => save("product", { id: p.id, name: p.name, noReturns: !!p.no_returns, costToMake: p.cost_to_make, active: !!p.active, ...patch });
              const setUsual = (price: number | null, retail: number | null) => save("usual", { productId: p.id, season, price: price ?? 0, retail });
              return (
                <tr key={p.id} className={p.active ? "" : "gone"}>
                  <td><AutoInput label="Product name" value={p.name} onSave={async (v) => { await upd({ name: v }); }} /></td>
                  <td><AutoInput kind="money" label="Retail" width={70} value={centsStr(u?.retail)} placeholder="none" onSave={async (v) => { await setUsual(u?.price ?? 0, toCents(v)); }} /></td>
                  <td><AutoInput kind="money" label="Usual price" width={70} value={centsStr(u?.price)} onSave={async (v) => { await setUsual(toCents(v), u?.retail ?? null); }} /></td>
                  <td><AutoInput kind="money" label="Cost to make" width={70} value={centsStr(p.cost_to_make)} placeholder="not known" onSave={async (v) => { await upd({ costToMake: toCents(v) }); }} /></td>
                  <td><input type="checkbox" checked={!!p.no_returns} onChange={(e) => void upd({ noReturns: e.target.checked })} aria-label="No returns" /></td>
                  <td>{p.active ? <button className="link bad small" onClick={() => void upd({ active: false })}>Stop selling</button> : <button className="link small" onClick={() => void upd({ active: true })}>Sell again</button>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <form className="inline" onSubmit={async (ev) => {
          ev.preventDefault();
          const price = parseMoney(np.price), retail = np.retail.trim() ? parseMoney(np.retail) : null;
          if (!np.name.trim()) return setBad("Enter the product name.");
          if (price === null) return setBad("Enter the usual price, like 2.79.");
          try {
            const r = (await save("product", { name: np.name, noReturns: np.noReturns })) as { id: string };
            await save("usual", { productId: r.id, season, price, retail, allSets: true });
            setNp({ name: "", price: "", retail: "", noReturns: false }); setBad("");
          } catch (x) { setBad((x as Error).message); }
        }}>
          <input placeholder="New product" value={np.name} onChange={(e) => setNp({ ...np, name: e.target.value })} />
          <input placeholder="Retail (optional)" className="num" value={np.retail} onChange={(e) => setNp({ ...np, retail: e.target.value })} />
          <input placeholder="Usual price" className="num" value={np.price} onChange={(e) => setNp({ ...np, price: e.target.value })} />
          <label className="chk"><input type="checkbox" checked={np.noReturns} onChange={(e) => setNp({ ...np, noReturns: e.target.checked })} />No returns</label>
          <button className="btn small">Add product</button>
        </form>
        {bad && <p className="bad">{bad}</p>}
      </section>

      <section className="card">
        <div className="cardhead">
          <h2>Prices & presets by store</h2>
          <select value={storeNum} onChange={(e) => setStoreNum(Number(e.target.value))}>
            {d.stores.filter((s) => s.active).map((s) => <option key={s.num} value={s.num}>#{s.num} {s.name} ({typeLabel(s)})</option>)}
          </select>
        </div>
        <p className="muted">Changes here only affect <b>{SEASON_NAME[season]}</b>. Preset = how many the driver brings by default (the driver can still change it at the stop).</p>
        {st && (
          <table className="tbl">
            <thead><tr><th>Carries</th><th>Product</th><th>Price (store pays)</th><th>Retail sticker</th><th>Preset qty</th></tr></thead>
            <tbody>
              {d.products.filter((p) => p.active).map((p) => {
                const pr = d.prices.find((x) => x.store_num === st.num && x.product_id === p.id && x.season === season);
                const ps = d.presets.find((x) => x.store_num === st.num && x.product_id === p.id && x.season === season);
                const u = usual(p.id);
                const setPrice = (price: number | null, retail: number | null) => save("price", { storeNum: st.num, productId: p.id, season, price: price ?? 0, retail });
                return (
                  <tr key={p.id} className={pr ? "" : "off"}>
                    <td><input type="checkbox" aria-label={"Carries " + p.name} checked={!!pr} onChange={async (e) => {
                      if (e.target.checked) await save("price", { storeNum: st.num, productId: p.id, season, price: u?.price ?? 0, retail: u?.retail ?? null, allSets: true });
                      else await save("price", { storeNum: st.num, productId: p.id, carried: false });
                    }} /></td>
                    <td>{p.name}</td>
                    <td>{pr && <AutoInput kind="money" label="Price" width={70} value={centsStr(pr.price)} onSave={async (v) => { await setPrice(toCents(v), pr.retail); }} />}</td>
                    <td>{pr && <AutoInput kind="money" label="Retail" width={70} value={centsStr(pr.retail)} placeholder="none" onSave={async (v) => { await setPrice(pr.price, toCents(v)); }} />}</td>
                    <td>{pr && <AutoInput kind="int" label="Preset" width={50} value={String(ps?.qty ?? 0)} onSave={async (v) => { await save("preset", { storeNum: st.num, productId: p.id, season, qty: Number(v || 0) }); }} />}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </section>
    </>
  );
}

/* ---------- Invoices ---------- */
function Invoices({ d }: { d: All }) {
  const [dates, setDates] = useState<string[] | null>(null);
  const [date, setDate] = useState("");
  const [invs, setInvs] = useState<Invoice[]>([]);
  const [open, setOpen] = useState<Invoice[] | null>(null);
  const [hist, setHist] = useState<Invoice | null>(null);
  useEffect(() => { void api<string[]>("/api/office/dates").then((x) => { setDates(x); setDate(x[0] ?? todayISO()); }); }, []);
  useEffect(() => { if (date) void api<Invoice[]>(`/api/office/invoices?from=${date}&to=${date}`).then(setInvs); }, [date]);
  const byStop = useMemo(() => {
    const m = new Map<string, Invoice[]>();
    for (const i of invs) { const k = i.bundleId + ":" + i.store.num; m.set(k, [...(m.get(k) ?? []), i]); }
    return [...m.values()].map((g) => g.sort((a) => (a.kind === "consign-settle" ? -1 : 1)));
  }, [invs]);
  const tot = invs.reduce((t, i) => ({ due: t.due + (i.kind === "consign-drop" ? 0 : i.totals.due), paid: t.paid + (i.payment?.paid ?? 0) }), { due: 0, paid: 0 });
  return (
    <section className="card">
      <div className="cardhead">
        <h2>Invoices & returns</h2>
        <label>Visit date <select value={date} onChange={(e) => setDate(e.target.value)}>
          {(dates?.length ? dates : [todayISO()]).map((x) => <option key={x} value={x}>{usDate(x)}</option>)}
        </select></label>
      </div>
      {dates && dates.length === 0 && <p className="muted">No invoices from the phones yet. They show up here when a driver's phone has signal.</p>}
      {invs.length > 0 && (
        <table className="tbl">
          <thead><tr><th>Invoice #</th><th>Store</th><th>Type</th><th>Delivered on</th><th className="r">Received</th><th className="r">Credit</th><th className="r">Due</th><th className="r">Paid</th><th>Driver</th></tr></thead>
          <tbody>
            {byStop.flatMap((g) => g.map((i) => (
              <tr key={i.key}>
                <td><button className="link" onClick={() => setOpen(g)}>{i.no}</button>{i.correction && <button className="tag fix" onClick={() => setHist(i)}>Corrected</button>}</td>
                <td>#{i.store.num} {i.store.name}</td>
                <td>{i.kind === "consign-settle" ? "Consignment, settled" : i.kind === "consign-drop" ? "Consignment, delivered" : i.kind === "salon" ? "Nail salon" : "Cash"}</td>
                <td>{usDate(i.deliveryDate)}</td>
                <td className="r">{i.kind === "consign-settle" ? "" : money(i.totals.received)}</td>
                <td className="r">{i.kind === "cash" ? money(i.totals.credit) : ""}</td>
                <td className="r">{i.kind === "consign-drop" ? <span className="muted">next visit</span> : money(i.totals.due)}</td>
                <td className={"r" + (i.payment && i.payment.paid !== i.totals.due ? " warn" : "")}>{i.payment ? (i.payment.paid < 0 ? money(-i.payment.paid) + " paid back" : money(i.payment.paid) + (!["cash", "paid"].includes(i.payment.method) ? " " + (i.payment.method === "mo" ? "MO" : i.payment.method) : "")) : ""}{i.payment?.note ? <small className="muted"> “{i.payment.note}”</small> : null}</td>
                <td>{i.driver}</td>
              </tr>
            )))}
            <tr className="sum"><td colSpan={6}>Total</td><td className="r">{money(tot.due)}</td><td className="r">{money(tot.paid)}</td><td /></tr>
          </tbody>
        </table>
      )}
      {open && <Popup title={`#${open[0].store.num} ${open[0].store.name}`} onClose={() => setOpen(null)} wide={open.length > 1}><Receipts invs={open} /><button className="btn ghost" onClick={() => window.print()}>Reprint</button></Popup>}
      {hist && (
        <Popup title={`Invoice ${hist.no}: change history`} onClose={() => setHist(null)}>
          {hist.history.map((h) => <p key={h.version}>Version {h.version}, saved {new Date(h.savedAt).toLocaleString()}{h.reason ? <> · reason: “{h.reason}”</> : null} · due {money(h.totals.due)}</p>)}
          <p><b>Now: version {hist.version}</b>{hist.correction ? <> · reason: “{hist.correction.reason}”</> : null} · due {money(hist.totals.due)}</p>
          <Receipts invs={[hist]} />
        </Popup>
      )}
      <p className="tiny">{d.routes.length} route(s). Corrected invoices keep their number; the change history keeps every earlier version.</p>
    </section>
  );
}

/* ---------- Money counts ---------- */
function Money() {
  const [from, setFrom] = useState(addDays(todayISO(), -13));
  const [to, setTo] = useState(todayISO());
  const [rows, setRows] = useState<(MoneyCount & { route: string; date: string; driver: string })[] | null>(null);
  useEffect(() => { void api<typeof rows>(`/api/office/counts?from=${from}&to=${to}`).then(setRows); }, [from, to]);
  const stM = (a: number, b: number) => (a === b ? <span className="ok">Matches</span> : a < b ? <span className="bad">Short {money(b - a)}</span> : <span className="warn">Over {money(a - b)}</span>);
  return (
    <section className="card">
      <div className="cardhead"><h2>Money counts</h2><span><input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /> to <input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></span></div>
      {rows?.length === 0 && <p className="muted">No money counts in these dates.</p>}
      {rows && rows.length > 0 && (
        <table className="tbl">
          <thead><tr><th>Date</th><th>Route</th><th>Driver</th><th className="r">Counted</th><th className="r">Receipts say</th><th></th><th>Cash · checks · money orders</th><th>Note</th></tr></thead>
          <tbody>
            {rows.map((r) => {
              const v = r.versions[r.versions.length - 1];
              // Woojin: drivers add up everything at the end of the route; only the grand total is compared.
              const cash = countedCash(v.count.bills, v.count.coins);
              const ck = v.count.checkTotal ?? 0, mo = v.count.moTotal ?? 0;
              const total = cash + ck + mo, exp = v.expected.total ?? v.expected.cash + v.expected.checkTotal + v.expected.moTotal;
              return (
                <tr key={r.bundleId}>
                  <td>{usDate(r.date)}</td><td>{r.route}</td><td>{r.driver}</td>
                  <td className="r">{money(total)}</td><td className="r">{money(exp)}</td>
                  <td>{stM(total, exp)}</td>
                  <td>{money(cash)} · {v.count.checks} check{v.count.checks === 1 ? "" : "s"} {money(ck)} · {v.count.moneyOrders} MO {money(mo)}</td>
                  <td>{v.note}{r.versions.length > 1 && <small className="muted"> Counted {r.versions.length} times. First count {money(countedCash(r.versions[0].count.bills, r.versions[0].count.coins))}. Reason: {v.recountReason}</small>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </section>
  );
}

/* ---------- Sales & profit ---------- */
function Sales({ d }: { d: All }) {
  const [weeks, setWeeks] = useState(4);
  const to = todayISO(), from = addDays(to, -7 * weeks + 1);
  const [lines, setLines] = useState<Line[] | null>(null);
  useEffect(() => { void api<Line[]>(`/api/office/lines?from=${from}&to=${to}`).then(setLines); }, [from, to]);
  const cost = (id: string) => d.products.find((p) => p.id === id)?.cost_to_make ?? null;
  const calc = useMemo(() => {
    const t = { sales: 0, delivered: 0, returned: 0, returnsCost: 0, missed: 0, flowerCost: 0, costKnown: true };
    const byStore = new Map<number, { sales: number; delivered: number; returned: number }>();
    const byProd = new Map<string, { name: string; sales: number; delivered: number; returned: number }>();
    for (const l of lines ?? []) {
      // Sales = flowers sold x our price. Cash: delivered - returned (credit). Consignment: what sold from last week.
      const sales = l.kind === "consign-settle" ? (l.sold ?? 0) * l.price : l.kind === "consign-drop" ? 0 : (l.delivered - l.returned) * l.price;
      const c = cost(l.product_id);
      if (c === null && (l.delivered || l.returned)) t.costKnown = false;
      t.sales += sales; t.delivered += l.delivered; t.returned += l.returned;
      t.missed += l.returned * l.price; t.returnsCost += l.returned * (c ?? 0); t.flowerCost += l.delivered * (c ?? 0);
      const s = byStore.get(l.store_num) ?? { sales: 0, delivered: 0, returned: 0 };
      byStore.set(l.store_num, { sales: s.sales + sales, delivered: s.delivered + l.delivered, returned: s.returned + l.returned });
      const p = byProd.get(l.product_id) ?? { name: l.name, sales: 0, delivered: 0, returned: 0 };
      byProd.set(l.product_id, { ...p, sales: p.sales + sales, delivered: p.delivered + l.delivered, returned: p.returned + l.returned });
    }
    return { t, byStore: [...byStore.entries()].sort((a, b) => b[1].sales - a[1].sales), byProd: [...byProd.entries()].sort((a, b) => b[1].sales - a[1].sales) };
  }, [lines, d.products]);
  const { t } = calc;
  const rate = (r: number, dl: number) => (dl ? Math.round((r / dl) * 100) + "%" : "—");
  const storeName = (n: number) => d.stores.find((s) => s.num === n)?.name ?? "";
  return (
    <>
      <section className="card">
        <div className="cardhead"><h2>Sales & profit</h2>
          <select value={weeks} onChange={(e) => setWeeks(Number(e.target.value))}>{[1, 2, 4, 8, 13, 26, 52].map((w) => <option key={w} value={w}>Last {w} week{w > 1 ? "s" : ""}</option>)}</select>
        </div>
        <p className="muted">{usDate(from)} to {usDate(to)}, from the invoices the phones sent.</p>
        <div className="kpis">
          <div className="kpi big"><small>Sales (money collected)</small><b>{money(t.sales)}</b></div>
          <div className="kpi"><small>Profit</small><b>{t.costKnown ? money(t.sales - t.flowerCost) : "—"}</b>{!t.costKnown && <em>Enter "cost to make" for every product to see profit</em>}</div>
          <div className="kpi"><small>Flowers delivered</small><b>{t.delivered}</b></div>
          <div className="kpi"><small>Returned</small><b>{t.returned}</b><em>{rate(t.returned, t.delivered)} return rate</em></div>
          <div className="kpi"><small>Cost of returns</small><b>{t.costKnown ? money(t.returnsCost) : "—"}</b><em>the real loss: cost to make them</em></div>
          <div className="kpi"><small>Missed income</small><b>{money(t.missed)}</b><em>returned × our price</em></div>
        </div>
      </section>
      <div className="cols">
        <section className="card grow">
          <h2>By store</h2>
          <table className="tbl"><thead><tr><th>Store</th><th className="r">Sales</th><th className="r">Delivered</th><th className="r">Returned</th><th className="r">Return rate</th></tr></thead>
            <tbody>{calc.byStore.map(([n, s]) => <tr key={n}><td>#{n} {storeName(n)}</td><td className="r">{money(s.sales)}</td><td className="r">{s.delivered}</td><td className="r">{s.returned}</td><td className="r">{rate(s.returned, s.delivered)}</td></tr>)}</tbody></table>
        </section>
        <section className="card grow">
          <h2>By product</h2>
          <table className="tbl"><thead><tr><th>Product</th><th className="r">Sales</th><th className="r">Delivered</th><th className="r">Returned</th><th className="r">Return rate</th></tr></thead>
            <tbody>{calc.byProd.map(([id, p]) => <tr key={id}><td>{p.name}</td><td className="r">{money(p.sales)}</td><td className="r">{p.delivered}</td><td className="r">{p.returned}</td><td className="r">{rate(p.returned, p.delivered)}</td></tr>)}</tbody></table>
        </section>
      </div>
    </>
  );
}

/* ---------- Phones ---------- */
function Phones({ d, save }: { d: All; save: Save }) {
  const [show, setShow] = useState(false);
  return (
    <>
      <section className="card">
        <h2>Connect a driver's phone</h2>
        <ol className="steps">
          <li>On the phone, open the FLOWERMAN app and tap <b>Settings and printer</b>.</li>
          <li>Under <b>Office connection</b>, type the office address: <code>{location.origin}</code></li>
          <li>Type the phone code: {show ? <code>{d.phoneKey}</code> : <button className="link" onClick={() => setShow(true)}>Show phone code</button>}</li>
          <li>Tap <b>Connect</b>. The phone gets its own range of invoice numbers.</li>
        </ol>
        <p className="tiny">Keep the phone code private. Anyone with it can send invoices to the office.</p>
      </section>
      <section className="card">
        <h2>Phones</h2>
        {d.devices.length === 0 ? <p className="muted">No phone has connected yet.</p> : (
          <table className="tbl">
            <thead><tr><th>Phone</th><th>Driver</th><th>Route it downloads</th><th>Invoice numbers</th><th>Last seen</th></tr></thead>
            <tbody>{d.devices.map((x) => (
              <tr key={x.device_id}>
                <td className="muted">{x.device_id}</td><td>{x.driver || <span className="muted">no name</span>}</td>
                <td><select value={x.route_id ?? ""} onChange={(e) => void save("device", { deviceId: x.device_id, routeId: e.target.value })}><option value="">Driver picks</option>{d.routes.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></td>
                <td>{x.block_start ? `${x.block_start} to ${x.block_end}` : "—"}</td>
                <td>{x.last_seen ? new Date(x.last_seen).toLocaleString() : "—"}</td>
              </tr>
            ))}</tbody>
          </table>
        )}
        <p className="tiny">The next phone gets numbers from {d.nextBlock}. App numbers have 7 digits, so they never match the old paper invoices.</p>
      </section>
    </>
  );
}
