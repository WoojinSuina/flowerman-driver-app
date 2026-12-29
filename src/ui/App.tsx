import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Cents, Invoice, MoneyCount, Payment, RouteBundle, StopPlan, Visit, CashCount } from "../domain/types";
import { money, parseMoney, todayISO, usDate } from "../domain/money";
import {
  BILLS, carried, countedCash, defaultPayment, expectedMoney, freshVisit, hasReturns, isConsign, isSalon, makeInvoices, maxReturn,
  paidAmount, paymentNeedsNote, paymentOk, returnable, stopMath,
} from "../domain/invoice";
import { sampleBundle } from "../domain/sample";
import { clearPractice, db, DEFAULT_BLOCK, FIRST_APP_INVOICE, getSettings, nextInvoiceNo, numbersLeft, saveCount, saveInvoices, saveSettings, type Settings } from "../data/db";
import { connectOffice, fetchBundle, listRoutes, onSync, refreshWaiting, startAutoSync, syncNow, type RouteChoice, type SyncState } from "../data/sync";
import { canPrint, findPrinters, paperOf, paperWidthMm, printerKind, printInvoices, printWidthMm, testPrint, type PrinterChoice } from "../print/printer";
import { receiptLines } from "../print/receipt";
import { Bunny, Icon, Modal, ReceiptView, SigPad, Stepper, setPaperSize } from "./bits";

type Screen = "routes" | "stops" | "stop" | "sign" | "pay" | "printed" | "count" | "thanks" | "settings";
const TITLES: Record<Screen, string> = {
  routes: "Pick today's route", stops: "Today's stops", stop: "Delivery", sign: "Check & sign", pay: "Payment",
  printed: "Receipt", count: "Count the money", thanks: "Route finished", settings: "Settings",
};
const SEASON_NAME = { regular: "", val: "Valentine's Day", mom: "Mother's Day" } as const;

export default function App() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [bundles, setBundles] = useState<RouteBundle[]>([]);
  const [bundle, setBundle] = useState<RouteBundle | null>(null);
  const [visits, setVisits] = useState<Record<number, Visit>>({});
  const [invoices, setInvoices] = useState<Record<string, Invoice>>({});
  const [count, setCount] = useState<MoneyCount | null>(null);
  const [allDone, setAllDone] = useState<Record<string, boolean>>({});
  const [screen, setScreen] = useState<Screen>("routes");
  const [storeNum, setStoreNum] = useState<number | null>(null);
  const [visit, setVisit] = useState<Visit | null>(null);
  const [viewing, setViewing] = useState(false);
  const [editDel, setEditDel] = useState(false);
  const [editPaid, setEditPaid] = useState(false);
  const [paidStr, setPaidStr] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [ask, setAsk] = useState<null | { kind: "notnext"; num: number; next: number } | { kind: "fix"; text: string } | { kind: "oldroute"; b: RouteBundle }>(null);
  const [showEarlier, setShowEarlier] = useState(false);
  const [sync, setSync] = useState<SyncState | null>(null);
  const [online, setOnline] = useState(typeof navigator === "undefined" ? true : navigator.onLine);
  const body = useRef<HTMLDivElement>(null);

  const go = (s: Screen) => { setScreen(s); setErr(null); body.current?.scrollTo(0, 0); };

  const loadBundles = useCallback(async () => {
    const bs = await db.bundles.orderBy("date").reverse().toArray();
    setBundles(bs);
    const done: Record<string, boolean> = {};
    for (const b of bs) {
      const vs = await db.visits.where("bundleId").equals(b.id).toArray();
      done[b.id] = b.stops.length > 0 && b.stops.every((s) => vs.find((v) => v.storeNum === s.store.num && v.status === "done"));
    }
    setAllDone(done);
  }, []);

  useEffect(() => {
    (async () => {
      setSettings(await getSettings());
      await loadBundles();
      await refreshWaiting();
    })();
    const off = onSync(setSync);
    const stop = startAutoSync();
    const on = () => setOnline(true), offl = () => setOnline(false);
    window.addEventListener("online", on);
    window.addEventListener("offline", offl);
    return () => { off(); stop(); window.removeEventListener("online", on); window.removeEventListener("offline", offl); };
  }, [loadBundles]);

  const openBundle = async (b: RouteBundle) => {
    const vs = await db.visits.where("bundleId").equals(b.id).toArray();
    const inv = await db.invoices.where("bundleId").equals(b.id).toArray();
    setBundle(b);
    setVisits(Object.fromEntries(vs.map((v) => [v.storeNum, v])));
    setInvoices(Object.fromEntries(inv.map((i) => [i.key, i])));
    setCount((await db.counts.get(b.id)) ?? null);
    go("stops");
  };

  const loadSample = async () => {
    const b = sampleBundle(todayISO());
    if (!(await db.bundles.get(b.id))) await db.bundles.put(b);
    const s = await getSettings();
    if (!s.block) { await saveSettings({ block: DEFAULT_BLOCK }); setSettings(await getSettings()); }
    await loadBundles();
    await openBundle((await db.bundles.get(b.id))!);
  };

  // Practice on a real route (Woojin asked). The route data is put into the private practice page
  // when it's built; it is never in the app code or the repo. Practice routes never send anything.
  const practice = (window as unknown as { __practiceRoutes?: PracticeData }).__practiceRoutes;
  const [practicePick, setPracticePick] = useState("");
  const loadPractice = async (route: string) => {
    const r = practice?.routes.find((x) => x.route === route);
    if (!practice || !r) return;
    const date = todayISO();
    const d = new Date(date + "T12:00:00"); d.setDate(d.getDate() - 7);
    const prev = d.toISOString().slice(0, 10);
    const b: RouteBundle = {
      id: `${route}:${date}:sample`, route, date, season: "regular", downloadedAt: new Date().toISOString(),
      products: practice.products, sample: true,
      practiceNote: `Practice copy of ${route} with your real stores and prices. Nothing is sent to the office. At consignment stores, last week's amounts are made up for practice.`,
      stops: r.stops.map((s) => (s.lastDrop ? { ...s, lastDrop: { ...s.lastDrop, date: prev } } : s)),
    };
    if (!(await db.bundles.get(b.id))) await db.bundles.put(b);
    const st = await getSettings();
    if (!st.block) { await saveSettings({ block: DEFAULT_BLOCK }); setSettings(await getSettings()); }
    await loadBundles();
    await openBundle((await db.bundles.get(b.id))!);
  };

  const [choices, setChoices] = useState<RouteChoice[] | null>(null);
  /** Downloads today's routes. A day can have two routes: a phone the office tied to one route gets only that one, otherwise all of today's. */
  const getRoutes = async (ids: string[]) => {
    setBusy(ids.length > 1 ? `Downloading today's ${ids.length} routes…` : "Downloading today's route…");
    try {
      const got: RouteBundle[] = [];
      for (const id of ids) {
        const b = await fetchBundle(id, todayISO());
        b.downloadedAt = new Date().toISOString();
        // Never overwrite a route the driver already started today.
        if (!(await db.bundles.get(b.id))) await db.bundles.put(b);
        got.push((await db.bundles.get(b.id))!);
      }
      setChoices(null);
      await loadBundles();
      setSettings(await getSettings());
      if (got.length === 1) await openBundle(got[0]);
    } catch (e) {
      setErr("Couldn't download the route. " + (e as Error).message);
    } finally { setBusy(null); }
  };
  const getRoute = (id: string) => getRoutes([id]);
  const downloadRoute = async () => {
    setErr(null);
    setBusy("Looking up today's routes…");
    try {
      const list = await listRoutes();
      setBusy(null);
      if (list.length === 0) return setErr("No route is scheduled for today. If there should be, the office can add today as an extra day.");
      await getRoutes(list.map((r) => r.id));
    } catch (e) {
      setBusy(null);
      setErr("Couldn't download the route. " + (e as Error).message);
    }
  };

  /* ---------- current stop ---------- */
  const stop: StopPlan | null = useMemo(() => bundle?.stops.find((s) => s.store.num === storeNum) ?? null, [bundle, storeNum]);
  const products = bundle?.products ?? [];
  const m = stop && visit ? stopMath(products, stop, visit) : null;
  const due = m ? m.due : 0; // negative: pay the store back
  const pay: Payment = visit?.payment ?? defaultPayment(due);

  const update = (patch: Partial<Visit>) => {
    setVisit((v) => {
      if (!v) return v;
      const nv = { ...v, ...patch };
      if (nv.status === "open") void db.visits.put(nv); // keep the draft if the phone dies mid-stop
      return nv;
    });
  };
  const setQ = (k: "delivered" | "returned", id: string, n: number) => visit && update({ [k]: { ...visit[k], [id]: n } } as Partial<Visit>);

  const openStop = (num: number) => {
    const s = bundle!.stops.find((x) => x.store.num === num)!;
    const v = visits[num];
    setStoreNum(num);
    setEditDel(false); setEditPaid(false); setPaidStr("");
    if (v?.status === "done") { setVisit(v); setViewing(true); go("printed"); return; }
    setVisit(v ?? freshVisit(bundle!.id, s));
    setViewing(false);
    go("stop");
  };

  const order = bundle?.stops.map((s) => s.store.num) ?? [];
  const isDone = (n: number) => visits[n]?.status === "done";
  const todo = order.filter((n) => !isDone(n));
  const routeFinished = order.length > 0 && todo.length === 0;

  const visitInvoices = (v: Visit | null) => (v?.invoiceKeys ?? []).map((k) => invoices[k]).filter(Boolean);

  const doPrint = async (invs: Invoice[]) => {
    setBusy(invs.length > 1 ? "Printing 2 receipts…" : "Printing receipt…");
    setErr(null);
    try {
      await printInvoices(invs, settings?.printer ?? null);
    } catch (e) {
      setErr((e as Error).message);
    } finally { setBusy(null); }
  };

  const finishStop = async () => {
    if (!bundle || !stop || !visit || !m) return;
    // Woojin: after signing it prints right away; the store takes the receipt to the back and pays.
    // Only an exception (different amount, not paid) is recorded after printing (savePayment).
    // Counted as paid in full; the type isn't recorded (Woojin: only add up the money at the end of the route).
    const payment: Payment = defaultPayment(m.due);
    try {
      // Practice route: "P" numbers, so practice never uses up real invoice numbers.
      const invoiceNo = visit.invoiceNo ?? (bundle.sample ? "P" + String(Object.values(visits).filter((x) => x.invoiceNo).length + 1).padStart(3, "0") : await nextInvoiceNo());
      const s = settings!;
      const existing = Object.fromEntries(visit.invoiceKeys.map((k) => [k, invoices[k]]));
      const v1 = { ...visit, payment, invoiceNo };
      const invs = makeInvoices({ bundle, stop, visit: v1, driver: s.driver, deviceId: s.deviceId, now: new Date().toISOString(), invoiceNo, existing });
      const saved: Visit = { ...v1, status: "done", fixing: undefined, invoiceKeys: invs.map((i) => i.key), doneAt: new Date().toISOString() };
      await saveInvoices(invs, saved); // saved on the phone BEFORE printing, so nothing is lost if printing fails
      setInvoices((x) => ({ ...x, ...Object.fromEntries(invs.map((i) => [i.key, i])) }));
      setVisits((x) => ({ ...x, [stop.store.num]: saved }));
      setVisit(saved);
      setSettings(await getSettings());
      setViewing(false);
      go("printed");
      void syncNow();
      await doPrint(invs);
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  /** A stop that printed but whose payment isn't recorded yet. */
  const needsPay = (v: Visit | undefined | null) => !!v && v.status === "done" && !v.payment;

  const savePayment = async (p: Payment) => {
    if (!visit || !stop) return;
    const now = new Date().toISOString();
    // Only the invoice the store pays on gets the payment (not the consignment delivery invoice).
    // A new version so the office gets it; this is not a correction, so no history entry.
    const changed = visitInvoices(visit).filter((i) => i.kind !== "consign-drop").map((i) => ({ ...i, payment: p, version: i.version + 1, updatedAt: now }));
    const saved: Visit = { ...visit, payment: p };
    await saveInvoices(changed, saved);
    setInvoices((x) => ({ ...x, ...Object.fromEntries(changed.map((i) => [i.key, i])) }));
    setVisits((x) => ({ ...x, [stop.store.num]: saved }));
    setVisit(saved);
    setEditPaid(false);
    go("printed");
    void syncNow();
  };

  const startFix = async (reason: string) => {
    const v: Visit = { ...visit!, status: "open", fixing: reason.trim(), signature: null, payment: null };
    await db.visits.put(v);
    setVisits((x) => ({ ...x, [v.storeNum]: v }));
    setVisit(v);
    setAsk(null); setViewing(false); setEditDel(false); setEditPaid(false); setPaidStr("");
    go("stop");
  };

  const back = () => {
    if (screen === "settings") return go(bundle ? "stops" : "routes");
    if (screen === "stops" || screen === "thanks") { void loadBundles(); return go("routes"); }
    if (screen === "stop" || screen === "printed" || screen === "count") return go("stops");
    if (screen === "sign") return go("stop");
    if (screen === "pay") { update({ payment: visits[visit!.storeNum]?.payment ?? null }); return go("printed"); }
  };

  if (!settings) return <div className="app" />;
  const season = bundle?.season ?? "regular";

  return (
    <div className={"app th-" + season}>
      {season !== "regular" && <div className="holbar">{SEASON_NAME[season]} amounts</div>}
      <header className="apphead">
        {screen !== "routes" ? <button className="back" aria-label="Back" onClick={back}><Icon n="left" s={24} w={2.6} /></button> : <span className="back" />}
        <span className="ttl">{TITLES[screen]}</span>
        <SyncPill sync={sync} online={online} onClick={() => go("settings")} />
      </header>

      <main className="appbody" ref={body}>
        {(window as unknown as { __memoryOnly?: boolean }).__memoryOnly && screen === "routes" && <div className="samplebar">This browser doesn't allow saving, so practice data is cleared when you close the page. The phone app keeps everything.</div>}
        {err && <div className="errbar" role="alert"><Icon n="alert" s={20} /><span>{err}</span></div>}

        {screen === "routes" && (
          <>
            {(() => {
              // Only today's deliveries are on the main screen, so nobody opens another day's route by mistake.
              const today = todayISO();
              const todays = bundles.filter((b) => b.date === today);
              const earlier = bundles.filter((b) => b.date !== today);
              const earlierOpen = earlier.filter((b) => !allDone[b.id]);
              const haveReal = todays.some((b) => !b.sample);
              return <>
                <div className="todayhead"><small>Today</small><b>{new Date(today + "T12:00:00").toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" })}</b></div>
                {todays.filter((b) => !allDone[b.id]).map((b) => <RouteCard key={b.id} b={b} done={false} onClick={() => openBundle(b)} />)}
                {todays.length === 0 && !choices && <p className="muted">No route on this phone for today yet. Download today's route while you still have signal.</p>}
                {choices && <>
                  <div className="lbl">Pick today's route</div>
                  {choices.map((r) => (
                    <button key={r.id} className="storecard" onClick={() => void getRoute(r.id)}>
                      <span className="snum"><Icon n="download" s={20} /></span><span className="sinfo"><b>{r.name}</b><small>{r.stops} stops</small></span>
                    </button>
                  ))}
                </>}
                {settings.serverUrl && settings.phoneKey && !choices
                  ? <button className={haveReal ? "btn link" : "btn"} onClick={downloadRoute}><Icon n="download" s={20} />{haveReal ? "Check for more routes today" : "Download today's route"}</button>
                  : null}
                {!todays.some((b) => b.sample) && <button className="btn ghost" onClick={loadSample}><Icon n="download" s={20} />Load the sample route (practice)</button>}
                {practice && (
                  <div className="practicepick">
                    <b>Practice with a real route</b>
                    <small>Your real stores and prices. Nothing is sent to the office.</small>
                    <select aria-label="Route to practice" value={practicePick} onChange={(e) => setPracticePick(e.target.value)}>
                      <option value="">Pick a route…</option>
                      {practice.routes.map((r) => <option key={r.route} value={r.route}>{r.route} · {r.stops.length} stops</option>)}
                    </select>
                    <button className="btn ghost" disabled={!practicePick} onClick={() => loadPractice(practicePick)}><Icon n="download" s={20} />Practice this route</button>
                  </div>
                )}
                {todays.some((b) => allDone[b.id]) && <div className="finhead">Finished today</div>}
                {todays.filter((b) => allDone[b.id]).map((b) => <RouteCard key={b.id} b={b} done onClick={() => openBundle(b)} />)}
                {earlier.length > 0 && (
                  <div className="earlier">
                    {earlierOpen.some((b) => !b.sample) && <div className="warnbar"><Icon n="alert" s={18} /><span>A route from an earlier day isn't finished. Its saved invoices still send to the office by themselves.</span></div>}
                    <button className="btn link" aria-expanded={showEarlier} onClick={() => setShowEarlier((x) => !x)}><Icon n={showEarlier ? "x" : "clock"} s={18} />{showEarlier ? "Hide earlier days" : `Earlier days (${earlier.length})`}</button>
                    {showEarlier && earlier.map((b) => <RouteCard key={b.id} b={b} done={!!allDone[b.id]} old onClick={() => setAsk({ kind: "oldroute", b })} />)}
                  </div>
                )}
              </>;
            })()}
            <button className="btn link" onClick={() => go("settings")}><Icon n="gear" s={18} />Settings and printer</button>
          </>
        )}

        {screen === "stops" && bundle && (
          <>
            <div className="routehead"><b>{bundle.route}</b><small>{usDate(bundle.date)} · {order.length} stops · {order.length - todo.length} done</small></div>
            {bundle.sample && <div className="samplebar">{bundle.practiceNote ?? "Practice route with sample stores. TEXACO (Store 10) is a real example; the rest are made up."}</div>}
            {routeFinished && <div className="alldone"><Icon n="check" s={20} w={3} />All stops on this route are finished.</div>}
            {routeFinished && order.some((n) => needsPay(visits[n])) && <div className="warnbar"><Icon n="alert" s={18} /><span>Record the payment at stop {order.filter((n) => needsPay(visits[n])).map((n) => order.indexOf(n) + 1).join(", ")} before counting the money.</span></div>}
            {routeFinished && !order.some((n) => needsPay(visits[n])) && <button className={count ? "btn ghost" : "cta"} onClick={() => go("count")}><Icon n="cash" s={20} />{count ? "Count the money again" : "Count the money"}</button>}
            {todo.map((n, j) => {
              const s = bundle.stops.find((x) => x.store.num === n)!;
              return <StopCard key={n} s={s} n={order.indexOf(n)} next={j === 0} fixing={!!visits[n]?.fixing} onClick={() => (j === 0 ? openStop(n) : setAsk({ kind: "notnext", num: n, next: todo[0] }))} />;
            })}
            {order.length - todo.length > 0 && <div className="finhead">Finished ({order.length - todo.length})</div>}
            {order.filter(isDone).map((n) => {
              const s = bundle.stops.find((x) => x.store.num === n)!;
              return <StopCard key={n} s={s} n={order.indexOf(n)} done nopay={needsPay(visits[n])} onClick={() => openStop(n)} />;
            })}
          </>
        )}

        {screen === "stop" && stop && visit && (
          <>
            <div className="storeinfo">
              <div className="sbadge"><small>Stop</small>{order.indexOf(stop.store.num) + 1}</div>
              <div><b>{stop.store.name}</b><small>Store {stop.store.num}{stop.store.addr ? <> · <Icon n="pin" s={13} /> {stop.store.addr}{stop.store.city ? ", " + stop.store.city : ""}</> : null}</small></div>
            </div>
            {visit.fixing && <div className="fixbar"><b>Fixing a printed invoice</b><span>Change what was wrong, have the store sign again, then print. The new receipt says CORRECTED and keeps the same invoice number.</span></div>}
            <div className={"typebar " + (isSalon(stop) ? "salon" : stop.store.type)}>
              {isSalon(stop) ? <><b>Nail salon</b><span>Rose petals only. They count the petals and pay now. No returns.</span></>
                : isConsign(stop) ? <><b>Consignment store</b><span>They pay for last week's flowers that sold. Two receipts print: last week's invoice settled, and today's delivery invoice for the store to keep.</span></>
                : <><b>Cash store</b><span>They pay for today's delivery now. Last week's unsold flowers are subtracted.</span></>}
            </div>
            <div className="secthead">
              <div><b>{isSalon(stop) ? "Petals delivered" : "Flowers delivered"}</b><small>{editDel ? "Editing delivered amounts" : "Preset amounts, locked"}</small></div>
              <button className={"editbtn" + (editDel ? " on" : "")} onClick={() => setEditDel((x) => !x)}><Icon n={editDel ? "check" : "pen"} s={16} w={2.4} />{editDel ? "Done" : "Edit"}</button>
            </div>
            <div className="prow g phead"><span /><span>{isSalon(stop) ? "" : "Retail"}</span><span>Cost</span><span>Qty</span></div>
            {carried(products, stop).map((p) => {
              const v = visit.delivered[p.id] ?? 0, pre = stop.preset[p.id] ?? 0;
              return (
                <div className={"prow g" + (editDel ? "" : " locked")} key={p.id}>
                  <div><b>{p.name}</b><small>preset {pre}</small></div>
                  <span className="stk"><Sticker c={stop.prices[p.id].retail} /></span>
                  <span className="pcost">{money(stop.prices[p.id].price)}</span>
                  <span className="qcell">{editDel ? <Stepper v={v} changed={v !== pre} set={(n) => setQ("delivered", p.id, n)} label={p.name + " delivered"} /> : <span className={"lockq" + (v !== pre ? " changed" : "")}>{v}</span>}</span>
                </div>
              );
            })}
            {hasReturns(stop) && (
              <>
                <div className="secthead ret"><div><b>Returns (unsold)</b><small>{isConsign(stop) ? "Count what is left from last week's delivery" : "Count what comes back"}</small></div></div>
                {isConsign(stop) && !stop.lastDrop && <p className="muted">First visit: nothing was left here last week, so nothing to settle.</p>}
                {returnable(products, stop).length > 0 && <div className="prow g phead"><span /><span>Retail</span><span>Cost</span><span>Return</span></div>}
                {returnable(products, stop).map((p) => {
                  const r = visit.returned[p.id] ?? 0;
                  const last = stop.lastDrop?.qty[p.id] ?? 0;
                  const price = stop.lastDrop?.prices[p.id]?.price ?? stop.prices[p.id]?.price ?? 0;
                  return (
                    <div className="prow g" key={p.id}>
                      <div><b>{p.name}</b>{isConsign(stop) && <small>last week {last}</small>}</div>
                      <span className="stk"><Sticker c={stop.lastDrop?.prices[p.id]?.retail ?? stop.prices[p.id]?.retail} /></span>
                      <span className="pcost">{money(price)}</span>
                      <span className="qcell"><Stepper v={r} max={maxReturn(stop, p.id)} set={(n) => setQ("returned", p.id, n)} label={p.name + " returned"} /></span>
                    </div>
                  );
                })}
              </>
            )}
          </>
        )}

        {screen === "sign" && stop && visit && (
          <>
            <div className="lbl">Check these with the store employee</div>
            <SignSummary stop={stop} visit={visit} products={products} m={m!} />
            {!isConsign(stop) && <DueMath m={m!} />}
            <SigPad value={visit.signature} onChange={(png) => update({ signature: png })} />
          </>
        )}

        {screen === "pay" && stop && visit && m && (
          <>
            {due < 0
              ? <div className="duebox payback"><small>Pay the store back · Store {stop.store.num}</small><b>{money(-due)}</b><em>Returns are more than today's delivery. Give the store this amount in cash.</em></div>
              : <div className="duebox"><small>Amount due · Store {stop.store.num}</small><b>{money(due)}</b></div>}
            <DueMath m={m} />
            {due < 0 && (
              <>
                <div className="mgrid two">
                  <button className={pay.method !== "none" ? "on" : ""} onClick={() => update({ payment: { method: "paid", paid: due, note: "" } })}><Icon n="cash" s={24} />Paid back</button>
                  <button className={pay.method === "none" ? "on" : ""} onClick={() => update({ payment: { method: "none", paid: 0, note: pay.note } })}><Icon n="x" s={24} />Not paid back</button>
                </div>
                {pay.method !== "none" && (
                  <>
                    <div className="paidrow">
                      <div><small>Amount paid back</small>
                        {editPaid
                          ? <input autoFocus inputMode="decimal" aria-label="Amount paid back" value={paidStr} onChange={(e) => { setPaidStr(e.target.value); const c = parseMoney(e.target.value); if (c !== null) update({ payment: { ...pay, method: "paid", paid: -c } }); }} />
                          : <b className="paidlock">{money(-pay.paid)}</b>}
                      </div>
                      <button className={"editbtn" + (editPaid ? " on" : "")} onClick={() => { if (!editPaid) setPaidStr((-pay.paid / 100).toFixed(2)); setEditPaid((x) => !x); }}>
                        <Icon n={editPaid ? "check" : "pen"} s={16} w={2.4} />{editPaid ? "Done" : "Edit"}
                      </button>
                    </div>
                    {!editPaid && pay.paid === due && <small className="paidhint">Full amount. Tap Edit only if you give back a different amount.</small>}
                    {editPaid && parseMoney(paidStr) === null && <small className="paidhint bad">Type an amount like 4.19</small>}
                  </>
                )}
                {paymentNeedsNote(pay, due) && (
                  <label className="field">
                    <span>{pay.method === "none" ? "Why wasn't the store paid back?" : "Why was the amount changed?"} <em>required, saved with the invoice</em></span>
                    <textarea rows={2} value={pay.note} placeholder="e.g. Store keeps the credit for next week" onChange={(e) => update({ payment: { ...pay, note: e.target.value } })} />
                  </label>
                )}
              </>
            )}
            {due > 0 && (
              <>
                <div className="mgrid two">
                  <button className={pay.method !== "none" ? "on" : ""} onClick={() => update({ payment: { ...pay, method: "paid", paid: pay.method === "none" ? due : pay.paid } })}><Icon n="cash" s={24} />Paid</button>
                  <button className={pay.method === "none" ? "on" : ""} onClick={() => update({ payment: { ...pay, method: "none", paid: 0 } })}><Icon n="clock" s={24} />Not paid</button>
                </div>
                {pay.method !== "none" && (
                  <>
                    <div className="paidrow">
                      <div><small>Amount paid</small>
                        {editPaid
                          ? <input autoFocus inputMode="decimal" aria-label="Amount paid" value={paidStr} onChange={(e) => { setPaidStr(e.target.value); const c = parseMoney(e.target.value); if (c !== null) update({ payment: { ...pay, paid: c } }); }} />
                          : <b className="paidlock">{money(pay.paid)}</b>}
                      </div>
                      <button className={"editbtn" + (editPaid ? " on" : "")} onClick={() => { if (!editPaid) setPaidStr((pay.paid / 100).toFixed(2)); setEditPaid((x) => !x); }}>
                        <Icon n={editPaid ? "check" : "pen"} s={16} w={2.4} />{editPaid ? "Done" : "Edit"}
                      </button>
                    </div>
                    {!editPaid && pay.paid === due && <small className="paidhint">Full amount. Tap Edit only if the store pays a different amount.</small>}
                    {editPaid && parseMoney(paidStr) === null && <small className="paidhint bad">Type an amount like 47.56</small>}
                  </>
                )}
                {paymentNeedsNote(pay, due) && (
                  <label className="field">
                    <span>{pay.method === "none" ? "Why didn't they pay?" : "Why was the amount changed?"} <em>required, saved with the invoice</em></span>
                    <textarea rows={2} value={pay.note} placeholder="e.g. Store will pay the rest next week" onChange={(e) => update({ payment: { ...pay, note: e.target.value } })} />
                  </label>
                )}
                <div className="remain"><span>Remaining balance</span><b className={due - paidAmount(pay) > 0 ? "owe" : "ok"}>{money(Math.max(0, due - paidAmount(pay)))}</b></div>
              </>
            )}
            <div className="signedok"><Icon n="check" s={16} w={3} />Signed by store employee</div>
          </>
        )}

        {screen === "printed" && stop && visit && (
          <>
            {needsPay(visit) && m && <button className="cta" onClick={() => { update({ payment: defaultPayment(due) }); go("pay"); }}>Record payment</button>}
            {visit.payment && m && m.due !== 0 && (visit.payment.method === "none" || visit.payment.paid !== due) && (
              <div className="paidok no"><Icon n="alert" s={18} /><span>{visit.payment.method === "none" ? (due < 0 ? "Not paid back" : "Not paid") : (due < 0 ? `Paid back ${money(-visit.payment.paid)}` : `Paid ${money(visit.payment.paid)}`)}{visit.payment.note ? `: ${visit.payment.note}` : ""}</span><button className="editbtn" onClick={() => go("pay")}><Icon n="pen" s={14} w={2.4} />Change</button></div>
            )}
            {!viewing && <div className="okmsg"><Icon n="check" s={28} w={3} /><div><b>Saved on the phone</b><small>{canPrint() ? "Sent to the printer. The receipt is also shown below. " : "Practice mode: the receipt is shown below instead of printing. "}It goes to the office when there's signal.</small></div></div>}
            {visitInvoices(visit).map((inv, i, all) => (
              <div key={inv.key}>
                {all.length > 1 && <div className="rlabel"><b>{i + 1}</b>{inv.kind === "consign-settle" ? "Last week's invoice, settled · store pays" : "Today's delivery invoice · store keeps it"}</div>}
                <ReceiptView lines={receiptLines(inv)} />
              </div>
            ))}
          </>
        )}

        {screen === "count" && bundle && (
          <MoneyCountScreen
            bundle={bundle}
            invoices={Object.values(invoices).filter((i) => i.bundleId === bundle.id)}
            prev={count}
            onSave={async (mc) => { await saveCount(mc); setCount(mc); void syncNow(); go("thanks"); }}
          />
        )}

        {screen === "thanks" && bundle && (
          <div className="thanks">
            <Bunny />
            <b>Thank you for your hard work!</b>
            <span>Every stop on the {bundle.route} route is done.</span>
            <div className="thanksum"><small>Stops</small><b>{order.length}</b></div>
            <span className="muted small">Drive safe. Everything is saved and goes to the office when there's signal.</span>
            <button className="cta" onClick={() => { void loadBundles(); go("routes"); }}>Back to routes</button>
            <button className="fixlink" onClick={() => go("count")}><Icon n="pen" s={14} w={2.4} />Made a mistake in the money count? Count again</button>
          </div>
        )}

        {screen === "settings" && <SettingsScreen settings={settings} sync={sync} onChange={async (p) => { await saveSettings(p); setSettings(await getSettings()); await refreshWaiting(); }} />}
      </main>

      {stop && visit && m && ["stop", "sign", "pay", "printed"].includes(screen) && (
        <footer className="appfoot">
          {screen !== "printed" && (
            <div className="totals">
              {m.kind === "consign" ? <><div><small>Sold</small><b>{money(m.sold)}</b></div><div><small>Left today</small><b>{money(m.received)}</b></div></>
                : m.kind === "salon" ? <div><small>Petals</small><b>{money(m.received)}</b></div>
                : <><div><small>Received</small><b>{money(m.received)}</b></div><div><small>Credit</small><b>-{money(m.credit)}</b></div></>}
              <div className="due"><small>Due</small><b>{money(due)}</b></div>
            </div>
          )}
          {screen === "stop" && <button className="cta" onClick={() => {
            setEditDel(false); setEditPaid(false);
            go("sign");
          }}>Next: check & sign<Icon n="right" s={20} w={2.6} /></button>}
          {screen === "sign" && <button className="cta" disabled={!visit.signature || !!busy} onClick={() => { setEditPaid(false); void finishStop(); }}>{!visit.signature ? "Sign to continue" : <><Icon n="printer" s={20} />{visit.fixing ? "Print corrected receipt" : isConsign(stop) ? "Print 2 receipts" : "Print receipt"}</>}</button>}
          {screen === "pay" && (() => {
            const p = m.due === 0 ? { method: "none" as const, paid: 0, note: "" } : pay;
            const ok = paymentOk(p, due) && !(editPaid && parseMoney(paidStr) === null);
            return <button className="cta" disabled={!ok || !!busy} onClick={() => void savePayment(p)}><Icon n="check" s={20} />{ok ? "Save payment" : "Write a note to continue"}</button>;
          })()}
          {screen === "printed" && (
            <>
              {m.due !== 0 && visit.payment && visit.payment.method !== "none" && visit.payment.paid === due && <button className="fixlink pay" onClick={() => go("pay")}><Icon n="cash" s={14} w={2.4} />{due < 0 ? "Didn't pay the store back in full?" : "Store paid a different amount or didn't pay?"}</button>}
              <button className="fixlink" onClick={() => setAsk({ kind: "fix", text: "" })}><Icon n="pen" s={14} w={2.4} />Something wrong? Fix this invoice</button>
              <button className="btn ghost" disabled={!!busy} onClick={() => doPrint(visitInvoices(visit))}><Icon n="printer" s={18} />{visit.invoiceKeys.length > 1 ? "Reprint both receipts" : "Reprint receipt"}</button>
              {viewing ? <button className="cta" onClick={() => go("stops")}><Icon n="left" s={20} w={2.6} />Back to stops</button>
                : routeFinished ? <button className="cta" onClick={() => go("count")}>Finish route<Icon n="right" s={20} w={2.6} /></button>
                : <button className="cta" onClick={() => go("stops")}>Next store<Icon n="right" s={20} w={2.6} /></button>}
            </>
          )}
        </footer>
      )}

      {ask?.kind === "notnext" && bundle && (() => {
        const a = bundle.stops.find((s) => s.store.num === ask.num)!.store, n = bundle.stops.find((s) => s.store.num === ask.next)!.store;
        return (
          <Modal>
            <Icon n="alert" s={30} />
            <b>This isn't the next stop</b>
            <span>You tapped stop {order.indexOf(a.num) + 1}, {a.name}. The next stop is stop {order.indexOf(n.num) + 1}, {n.name}.</span>
            <button className="cta" onClick={() => { setAsk(null); openStop(n.num); }}>Go to stop {order.indexOf(n.num) + 1}</button>
            <button className="btn ghost" onClick={() => { setAsk(null); openStop(a.num); }}>Open stop {order.indexOf(a.num) + 1} anyway</button>
            <button className="asknot" onClick={() => setAsk(null)}>Cancel</button>
          </Modal>
        );
      })()}
      {ask?.kind === "oldroute" && (
        <Modal>
          <Icon n="alert" s={30} />
          <b>This route is from {usDate(ask.b.date)}</b>
          <span>It's not today's delivery. Only open it to look at a receipt or to finish a stop you missed.</span>
          <button className="cta" onClick={() => { const b = ask.b; setAsk(null); void openBundle(b); }}>Open the {usDate(ask.b.date)} route</button>
          <button className="asknot" onClick={() => setAsk(null)}>Cancel</button>
        </Modal>
      )}
      {ask?.kind === "fix" && (
        <Modal>
          <Icon n="alert" s={30} />
          <b>Fix this invoice?</b>
          <span>You can change the amounts. The store employee signs again and a CORRECTED receipt prints with the same invoice number. The office keeps the old and the new one.</span>
          <label className="field"><span>What was wrong? <em>required</em></span>
            <textarea rows={2} autoFocus value={ask.text} placeholder="e.g. Wrong number of roses returned" onChange={(e) => setAsk({ kind: "fix", text: e.target.value })} /></label>
          <button className="cta" disabled={!ask.text.trim()} onClick={() => startFix(ask.text)}>{ask.text.trim() ? "Fix invoice" : "Write what was wrong"}</button>
          <button className="asknot" onClick={() => setAsk(null)}>Cancel</button>
        </Modal>
      )}
      {busy && <div className="printing"><Icon n="printer" s={40} /><b>{busy}</b><span>{canPrint() ? "Bluetooth printer" : "Practice mode"}</span></div>}
    </div>
  );
}

/** The retail sticker on the flowers: how drivers and store staff tell products apart. */
function Sticker({ c, small }: { c: number | null | undefined; small?: boolean }) {
  if (!c) return null;
  return <span className={"sticker" + (small ? " sm" : "")} aria-label={"Retail sticker " + money(c)}>{money(c)}</span>;
}

/** Shows how the amount due is worked out, line by line. */
function DueMath({ m }: { m: ReturnType<typeof stopMath> }) {
  // Consignment rows are color coded to match the Last Week (blue) and Return (orange) columns (Woojin asked).
  const rows: [string, string, string?][] =
    m.kind === "consign" ? [["Last week's delivery", money(m.lastValue), "cblue"], ["Returned", "− " + money(m.returnedValue), "corange"]]
    : m.kind === "salon" ? [["Petals delivered today", money(m.received)]]
    : [["Delivered today", money(m.received), "cgreen"], ["Returned (credit)", "− " + money(m.credit), "corange"]];
  return (
    <div className="duemath" aria-label="How the amount due is calculated">
      {rows.map(([a, b, c]) => <div key={a} className={c}><span>{a}</span><span>{b}</span></div>)}
      <div className="duetot"><span>Amount due</span><b className={m.due < 0 ? "neg" : ""}>{money(m.due)}</b></div>
    </div>
  );
}

function SyncPill({ sync, online, onClick }: { sync: SyncState | null; online: boolean; onClick: () => void }) {
  const w = sync?.waiting ?? 0;
  const label = !online ? (w ? `No signal · ${w} saved` : "No signal") : !sync?.configured ? (w ? `${w} on phone` : "On phone") : w ? `${w} to send` : "All sent";
  return <button className={"syncpill" + (!online || w ? " warn" : "")} onClick={onClick} title="Sending to the office"><Icon n={online ? "sync" : "cloudoff"} s={14} w={2.6} />{label}</button>;
}

function RouteCard({ b, done, old, onClick }: { b: RouteBundle; done: boolean; old?: boolean; onClick: () => void }) {
  return (
    <button className={"storecard" + (done ? " fin" : "") + (old ? " old" : "")} onClick={onClick}>
      <span className="snum"><Icon n="truck" s={22} /></span>
      <span className="sinfo"><b>{b.route}{b.sample ? " (practice)" : ""}</b><small>{usDate(b.date)} · {b.stops.length} stops</small></span>
      {done ? <span className="donechip"><Icon n="check" s={14} w={3} />Done</span> : <Icon n="right" s={20} />}
    </button>
  );
}

function StopCard({ s, n, next, done, fixing, nopay, onClick }: { s: StopPlan; n: number; next?: boolean; done?: boolean; fixing?: boolean; nopay?: boolean; onClick: () => void }) {
  return (
    <button className={"storecard" + (done ? " fin" : "") + (next ? " next" : "")} onClick={onClick}>
      {next && <span className="nexttag">NEXT STOP</span>}
      <span className="snum"><small>Stop</small>{n + 1}</span>
      <span className="sinfo">
        <b>{s.store.name}</b><small>Store {s.store.num}{s.store.addr ? " · " + s.store.addr : ""}</small>
        {isConsign(s) && <em className="ctype">Consignment</em>}
        {isSalon(s) && <em className="ctype salon">Nail salon · petals</em>}
        {fixing && <em className="ctype fix">Being fixed</em>}
      </span>
      {done && nopay ? <span className="donechip nopay"><Icon n="cash" s={14} w={2.4} />Record payment</span>
        : done ? <span className="donechip"><Icon n="printer" s={14} w={2.4} />Reprint</span> : <Icon n="right" s={20} />}
    </button>
  );
}

function SignSummary({ stop, visit, products, m }: { stop: StopPlan; visit: Visit; products: RouteBundle["products"]; m: ReturnType<typeof stopMath> }) {
  const del = carried(products, stop).filter((p) => (visit.delivered[p.id] ?? 0) > 0);
  const Cost = ({ c }: { c: number }) => <span className="cost">{money(c)}</span>;
  // Delivered and Return are what the store employee checks, so those columns are highlighted.
  if (isConsign(stop)) {
    const ret = returnable(products, stop);
    const lp = (id: string) => stop.lastDrop?.prices[id] ?? stop.prices[id];
    return (
      <div className="sumtbl consign">
        {ret.length > 0 && <>
          <div className="sumcap">Last week's delivery</div>
          <div className="sumrow c4 sumhead"><span>Flower</span><span>Retail</span><span>Cost</span><span className="hl cblue">Last Week</span><span className="hl corange">Return</span></div>
          {ret.map((p) => <div className="sumrow c4" key={p.id}><span>{p.name}</span><span className="stk"><Sticker c={lp(p.id)?.retail} small /></span><Cost c={lp(p.id)?.price ?? 0} /><b className="hl cblue">{stop.lastDrop?.qty[p.id] ?? 0}</b><b className="hl corange">{visit.returned[p.id] ?? 0}</b></div>)}
        </>}
        {/* Woojin: the amount due for last week sits between last week's and this week's delivery */}
        <DueMath m={m} />
        <div className="sumcap">Today's delivery (paid next visit)</div>
        <div className="sumrow c3 sumhead"><span>Flower</span><span>Retail</span><span>Cost</span><span className="hl">Delivered</span></div>
        {del.map((p) => <div className="sumrow c3" key={p.id}><span>{p.name}</span><span className="stk"><Sticker c={stop.prices[p.id].retail} small /></span><Cost c={stop.prices[p.id].price} /><b className="hl">{visit.delivered[p.id]}</b></div>)}
      </div>
    );
  }
  const rows = carried(products, stop).filter((p) => (visit.delivered[p.id] ?? 0) > 0 || (visit.returned[p.id] ?? 0) > 0);
  const ret = hasReturns(stop);
  const cls = "sumrow " + (ret ? "c4" : "c3");
  // Cash stores: same color coding as consignment (Delivered green like consignment's, Return orange), plain retail, bold cost (Woojin).
  const cash = !isSalon(stop), cb = "", co = cash ? " corange" : "";
  return (
    <div className={"sumtbl" + (cash ? " consign" : "")}>
      <div className={cls + " sumhead"}><span>{isSalon(stop) ? "Product" : "Flower"}</span><span>{isSalon(stop) ? "" : "Retail"}</span><span>Cost</span>{ret && <span className={"hl" + co}>Return</span>}<span className={"hl" + cb}>Delivered</span></div>
      {rows.map((p) => <div className={cls} key={p.id}><span>{p.name}</span><span className="stk"><Sticker c={stop.prices[p.id].retail} small /></span><Cost c={stop.prices[p.id].price} />{ret && <b className={"hl" + co}>{!p.noReturns ? visit.returned[p.id] ?? 0 : ""}</b>}<b className={"hl" + cb}>{visit.delivered[p.id] ?? 0}</b></div>)}
    </div>
  );
}

type PracticeData = { products: RouteBundle["products"]; routes: { route: string; stops: StopPlan[] }[] };

function MoneyCountScreen({ bundle, invoices, prev, onSave }: { bundle: RouteBundle; invoices: Invoice[]; prev: MoneyCount | null; onSave: (m: MoneyCount) => void }) {
  // Woojin: drivers don't record how each store paid. At the end they add up everything they have
  // (cash, every check, every money order) and the app compares the grand total with the receipts.
  const last = prev?.versions[prev.versions.length - 1];
  const toStr = (xs?: Cents[]) => (xs?.length ? xs.map((c) => (c / 100).toFixed(2)) : [""]);
  const [bills, setBills] = useState<Record<string, string>>(() => Object.fromEntries(Object.entries(last?.count.bills ?? {}).map(([k, v]) => [k, v ? String(v) : ""])));
  const [coins, setCoins] = useState(last ? (last.count.coins / 100).toFixed(2) : "");
  const [checks, setChecks] = useState<string[]>(() => toStr(last?.count.checkAmounts));
  const [mos, setMos] = useState<string[]>(() => toStr(last?.count.moAmounts));
  const [note, setNote] = useState("");
  const [why, setWhy] = useState("");
  const recount = !!prev;
  const exp = expectedMoney(invoices);
  const expTotal = exp.total ?? exp.cash + exp.checkTotal + exp.moTotal;
  const paidBack = invoices.reduce((t, i) => t + (i.payment && i.payment.method !== "none" && i.payment.paid < 0 ? -i.payment.paid : 0), 0);
  const num = (s: string) => { const n = parseInt(s, 10); return isNaN(n) || n < 0 ? 0 : n; };
  const billN = Object.fromEntries(BILLS.map((b) => [String(b), num(bills[String(b)] ?? "")]));
  const coinC = parseMoney(coins || "0") ?? 0;
  const cash = countedCash(billN, coinC);
  const amounts = (xs: string[]) => xs.map((x) => parseMoney(x || "0") ?? 0).filter((c) => c > 0);
  const ckA = amounts(checks), moA = amounts(mos);
  const ckT = ckA.reduce((t, c) => t + c, 0), moT = moA.reduce((t, c) => t + c, 0);
  const total = cash + ckT + moT;
  const allOk = total === expTotal;
  const needWhy = recount && !why.trim(), needNote = !allOk && !note.trim();
  const digits = (f: (s: string) => void) => (e: React.ChangeEvent<HTMLInputElement>) => f(e.target.value.replace(/[^0-9]/g, ""));
  const save = () => {
    const count: CashCount = { bills: billN, coins: coinC, checks: ckA.length, moneyOrders: moA.length, checkTotal: ckT, moTotal: moT, checkAmounts: ckA, moAmounts: moA };
    onSave({ bundleId: bundle.id, versions: [...(prev?.versions ?? []), { count, expected: { ...exp, total: expTotal }, note: note.trim(), recountReason: recount ? why.trim() : undefined, savedAt: new Date().toISOString() }] });
  };
  // A plain function (not a component) so the inputs keep focus while typing.
  const list = (label: string, xs: string[], set: (f: (x: string[]) => string[]) => void, sum: Cents) => (
    <div className="cbox">
      <div className="chead"><b>{label}s</b><span>{money(sum)}</span></div>
      {xs.map((x, i) => (
        <div className="crow" key={i}><span>{label} {i + 1} ($)</span>
          <input inputMode="decimal" placeholder="0.00" aria-label={`${label} ${i + 1} amount`} value={x} onChange={(e) => { const v = e.target.value.replace(/[^0-9.]/g, ""); set((a) => a.map((y, j) => (j === i ? v : y))); }} />
          {xs.length > 1 ? <button className="crm" aria-label={`Remove ${label.toLowerCase()} ${i + 1}`} onClick={() => set((a) => a.filter((_, j) => j !== i))}><Icon n="x" s={18} /></button> : <b />}
        </div>
      ))}
      <button className="btn ghost cadd" onClick={() => set((a) => [...a, ""])}>+ Add another {label.toLowerCase()}</button>
    </div>
  );
  return (
    <div className="cashup">
      {recount && <div className="fixbar"><b>Counting again</b><span>Fix the numbers below. Your first count is still kept for the office.</span></div>}
      {recount && <label className="field"><span>Why are you counting again? <em>required</em></span><textarea rows={2} value={why} placeholder="e.g. Typed 3 twenties instead of 4" onChange={(e) => setWhy(e.target.value)} /></label>}
      <div className="lbl">Add up everything you collected on the {bundle.route} route</div>
      <div className="cbox">
        <div className="chead"><b>Cash</b><span>{money(cash)}</span></div>
        {BILLS.map((b) => (
          <div className="crow" key={b}><span>${b} bills</span><input inputMode="numeric" placeholder="0" aria-label={`$${b} bills`} value={bills[String(b)] ?? ""} onChange={digits((v) => setBills((x) => ({ ...x, [String(b)]: v })))} /><b>{money(billN[String(b)] * b * 100)}</b></div>
        ))}
        <div className="crow"><span>Coins ($)</span><input inputMode="decimal" placeholder="0.00" aria-label="Coins" value={coins} onChange={(e) => setCoins(e.target.value.replace(/[^0-9.]/g, ""))} /><b>{money(coinC)}</b></div>
      </div>
      {list("Check", checks, setChecks, ckT)}
      {list("Money order", mos, setMos, moT)}
      <div className="cbox ctotal">
        <div className="crow"><span>Cash</span><b>{money(cash)}</b></div>
        <div className="crow"><span>Checks ({ckA.length})</span><b>{money(ckT)}</b></div>
        <div className="crow"><span>Money orders ({moA.length})</span><b>{money(moT)}</b></div>
        <div className="ctot"><span>Total counted</span><b>{money(total)}</b></div>
        <div className="ctot"><span>Receipts say</span><b>{money(expTotal)}</b><em className={"cmatch " + (allOk ? "ok" : "bad")}>{allOk ? "Matches" : (total < expTotal ? "Short " : "Over ") + money(Math.abs(total - expTotal))}</em></div>
        {paidBack > 0 && <p className="muted small">Already takes off {money(paidBack)} you paid back to stores.</p>}
      </div>
      {allOk ? <div className="alldone"><Icon n="check" s={20} w={3} />Everything matches.</div> : (
        <label className="field"><span>Something doesn't match. What happened? <em>required</em></span>
          <textarea rows={2} value={note} placeholder="e.g. Store #38 will bring the check tomorrow" onChange={(e) => setNote(e.target.value)} /></label>
      )}
      <button className="cta" disabled={needWhy || needNote} onClick={save}>{needWhy ? "Write why you're counting again" : needNote ? "Write a note to continue" : "Save count and finish"}</button>
      <p className="tiny">The count is saved with the route and sent to the office.</p>
    </div>
  );
}

function SettingsScreen({ settings, sync, onChange }: { settings: Settings; sync: SyncState | null; onChange: (p: Partial<Omit<Settings, "k">>) => Promise<void> }) {
  const [driver, setDriver] = useState(settings.driver);
  const [server, setServer] = useState(settings.serverUrl);
  const [key, setKey] = useState(settings.phoneKey);
  const [connecting, setConnecting] = useState(false);
  const [officeMsg, setOfficeMsg] = useState<string | null>(null);
  const [found, setFound] = useState<PrinterChoice[] | null>(null);
  const [addr, setAddr] = useState("");
  const pr = settings.printer;
  const setPrinter = async (p: PrinterChoice) => { await onChange({ printer: p }); setPaperSize(printWidthMm(p), paperWidthMm(p)); };
  const [msg, setMsg] = useState<string | null>(null);
  const [startNo, setStartNo] = useState(String(settings.block?.next ?? FIRST_APP_INVOICE));
  const b = settings.block;
  const scan = async () => {
    setMsg("Looking for printers… Make sure the printer is turned on.");
    try { const list = await findPrinters(); setFound(list); setMsg(list.length ? null : "No printer found. Turn it on, hold it close and try again."); }
    catch (e) { setMsg((e as Error).message); }
  };
  const startN = parseInt(startNo, 10);
  const startOk = !isNaN(startN) && startN >= FIRST_APP_INVOICE && startN < 10_000_000;
  return (
    <div className="settings">
      <section>
        <h3>Driver</h3>
        <label className="field"><span>Your name</span><input value={driver} onChange={(e) => setDriver(e.target.value)} onBlur={() => onChange({ driver: driver.trim() })} /></label>
      </section>
      <section>
        <h3>Printer</h3>
        <p>{pr ? <>Using <b>{pr.name}</b></> : "No printer picked yet."}</p>
        {canPrint() ? (
          <>
            <p className="muted small">Turn the printer on first. A Brother RJ-4230B shows up with a name starting "RJ-4230B".</p>
            <button className="btn ghost" onClick={scan}><Icon n="bt" s={18} />Find printer</button>
            {found?.map((p) => (
              <button key={p.address} className="storecard" onClick={async () => { await setPrinter(p); setFound(null); setMsg("Printer saved. Print a test page to check it."); }}>
                <span className="snum"><Icon n="printer" s={20} /></span><span className="sinfo"><b>{p.name}</b><small>{p.address}{printerKind(p) === "brother" ? " · Brother" : ""}</small></span>
              </button>
            ))}
            {found && found.length === 0 && <p className="muted small">Not in the list? Pair the printer in the phone's Bluetooth settings, or type its Bluetooth address below (it's on the printer's settings printout).</p>}
            <details className="manual">
              <summary>Type the printer's Bluetooth address</summary>
              <label className="field"><span>Bluetooth address (like 00:80:77:12:34:56)</span><input value={addr} autoCapitalize="characters" onChange={(e) => setAddr(e.target.value)} /></label>
              <button className="btn ghost" disabled={!/^([0-9A-F]{2}:){5}[0-9A-F]{2}$/i.test(addr.trim())} onClick={async () => { await setPrinter({ address: addr.trim().toUpperCase(), name: "Brother RJ-4230B", kind: "brother" }); setMsg("Printer saved. Print a test page to check it."); }}>Use this address</button>
            </details>
            {pr && (
              <>
                <label className="field"><span>Printer type</span>
                  <select value={printerKind(pr)} onChange={(e) => void setPrinter({ ...pr, kind: e.target.value as "brother" | "escpos" })}>
                    <option value="brother">Brother RuggedJet (RJ-4230B)</option>
                    <option value="escpos">Receipt printer (ESC/POS, e.g. Rongta)</option>
                  </select></label>
                {printerKind(pr) === "brother" && (
                  <>
                    <label className="field"><span>Paper width</span>
                      <select value={paperOf(pr)} onChange={(e) => void setPrinter({ ...pr, paper: Number(e.target.value) as 58 | 80 | 102 })}>
                        <option value={102}>4 inch (102 mm)</option>
                        <option value={80}>3 inch (80 mm)</option>
                        <option value={58}>2 inch (58 mm)</option>
                      </select></label>
                    <label className="chkrow"><input type="checkbox" checked={!!pr.mirror} onChange={(e) => void setPrinter({ ...pr, mirror: e.target.checked })} />The test page printed backwards (mirror it)</label>
                  </>
                )}
                <button className="btn ghost" onClick={async () => { try { setMsg("Printing the test page…"); await testPrint(pr); setMsg("Test page sent. LEFT should be on the left."); } catch (e) { setMsg((e as Error).message || "Can't reach the printer. Is it on?"); } }}><Icon n="printer" s={18} />Print a test page</button>
              </>
            )}
          </>
        ) : <p className="muted">Printing works in the Android app. In a web browser, receipts show on screen instead.</p>}
        {msg && <p className="note">{msg}</p>}
      </section>
      <section>
        <h3>Invoice numbers</h3>
        <p className="muted">App invoices have 7 digits (from 1000001), so they never match the old 6-digit paper invoices.</p>
        {b ? <p>Next number <b>{b.next}</b> · {numbersLeft(b).toLocaleString()} left on this phone (up to {b.end})</p> : <p>Not set up yet.</p>}
        {b?.fromOffice ? <p className="tiny">The office gave this phone its own range, so no other phone uses these numbers.</p> : <>
        <label className="field"><span>Start this phone at</span><input inputMode="numeric" value={startNo} onChange={(e) => setStartNo(e.target.value.replace(/[^0-9]/g, ""))} /></label>
        {!startOk && <small className="paidhint bad">Use a 7-digit number from 1000001.</small>}
        <button className="btn ghost" disabled={!startOk || startN === b?.next} onClick={() => onChange({ block: { start: startN, end: Math.max(startN, Math.min(9_999_999, startN + 4998)), next: startN } })}>Save starting number</button>
        <p className="tiny">With more than one phone, each phone gets its own range so two drivers never use the same number.</p>
        </>}
      </section>
      <section>
        <h3>Office connection</h3>
        <p className="muted">{sync?.waiting ? `${sync.waiting} item(s) saved on this phone, waiting to send.` : "Nothing waiting to send."}{sync?.lastError ? " Last try: " + sync.lastError : ""}</p>
        <label className="field"><span>Office address</span><input value={server} inputMode="url" autoCapitalize="off" placeholder="https://…" onChange={(e) => setServer(e.target.value)} /></label>
        <label className="field"><span>Phone code (from the office, Phones page)</span><input value={key} autoCapitalize="off" onChange={(e) => setKey(e.target.value)} /></label>
        <button className="btn ghost" disabled={!server.trim() || !key.trim() || connecting} onClick={async () => {
          setConnecting(true); setOfficeMsg(null);
          try {
            await onChange({ serverUrl: server.trim(), phoneKey: key.trim() });
            await connectOffice();
            await onChange({});
            setOfficeMsg("Connected to the office.");
            void syncNow();
          } catch (e) { setOfficeMsg((e as Error).message); } finally { setConnecting(false); }
        }}><Icon n="sync" s={18} />{connecting ? "Connecting…" : "Connect"}</button>
        {officeMsg && <p className="note">{officeMsg}</p>}
        <button className="btn ghost" disabled={!settings.serverUrl} onClick={() => void syncNow()}><Icon n="sync" s={18} />Send now</button>
      </section>
      <section>
        <h3>Practice</h3>
        <p className="muted">Practice receipts use numbers like P001 and are never sent to the office.</p>
        <button className="btn ghost" onClick={async () => { await clearPractice(); location.reload(); }}>Start the practice route over</button>
      </section>
      <p className="tiny">Phone ID {settings.deviceId}</p>
    </div>
  );
}
