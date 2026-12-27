import { useEffect, useRef, useState } from "react";
import type { RLine } from "../print/receipt";

const P: Record<string, string> = {
  left: "m15 18-6-6 6-6", right: "m9 18 6-6-6-6", check: "M20 6 9 17l-5-5", x: "M18 6 6 18M6 6l12 12",
  pen: "M12 20h9M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z",
  printer: "M6 9V2h12v7M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2M6 14h12v8H6z",
  bt: "m7 7 10 10-5 5V2l5 5L7 17",
  cash: "M4 6h16a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2ZM12 10a2 2 0 1 1 0 4 2 2 0 0 1 0-4M6 12h.01M18 12h.01",
  checkbk: "M3 6h18a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1ZM6 14h7M16 14h3M6 10h4",
  mo: "M4 4h16v16H4zM8 9h8M8 13h5M15 16l1.5 1.5L19 15",
  clock: "M12 2a10 10 0 1 1 0 20 10 10 0 0 1 0-20M12 6v6l4 2",
  alert: "m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3ZM12 9v4M12 17h.01",
  truck: "M10 17h4V5H2v12h3M20 17h2v-3.34a4 4 0 0 0-1.17-2.83L19 9h-5M14 17h1M7.5 15a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5M17.5 15a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5",
  pin: "M12 22s7-6.2 7-12a7 7 0 1 0-14 0c0 5.8 7 12 7 12zM12 7a3 3 0 1 1 0 6 3 3 0 0 1 0-6",
  plus: "M12 5v14M5 12h14", minus: "M5 12h14",
  gear: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68 1.65 1.65 0 0 0 10 3.17V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z",
  sync: "M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8M3 3v5h5M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16M16 16h5v5",
  cloudoff: "m2 2 20 20M5.78 5.78A7 7 0 0 0 9 19h8.5a4.5 4.5 0 0 0 1.31-.2M21.53 16.5A4.5 4.5 0 0 0 17.5 10h-1.79A7 7 0 0 0 9.9 5.1",
  download: "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3",
};

export function Icon({ n, s = 22, w = 2.2 }: { n: string; s?: number; w?: number }) {
  return (
    <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={w} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={P[n]} />
    </svg>
  );
}

export function Stepper({ v, set, max = 99, label, changed }: { v: number; set: (n: number) => void; max?: number; label: string; changed?: boolean }) {
  return (
    <div className="stepper" aria-label={label}>
      <button aria-label={"Less " + label} disabled={v <= 0} onClick={() => set(Math.max(0, v - 1))}><Icon n="minus" s={20} w={2.8} /></button>
      <b className={changed ? "changed" : ""}>{v}</b>
      <button aria-label={"More " + label} disabled={v >= max} onClick={() => set(Math.min(max, v + 1))}><Icon n="plus" s={20} w={2.8} /></button>
    </div>
  );
}

/** Finger signature. Reports a PNG (transparent background) after every stroke. */
export function SigPad({ value, onChange }: { value: string | null; onChange: (png: string | null) => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const dirty = useRef(false);
  useEffect(() => {
    const c = ref.current!;
    const r = c.getBoundingClientRect();
    const d = Math.max(2, window.devicePixelRatio || 1);
    c.width = r.width * d;
    c.height = r.height * d;
    const g = c.getContext("2d")!;
    g.scale(d, d);
    g.lineWidth = 3;
    g.lineCap = "round";
    g.lineJoin = "round";
    g.strokeStyle = "#111";
    if (value) {
      const img = new Image();
      img.onload = () => g.drawImage(img, 0, 0, r.width, r.height);
      img.src = value;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const pos = (e: React.PointerEvent) => {
    const r = ref.current!.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top] as const;
  };
  const down = (e: React.PointerEvent) => {
    e.preventDefault();
    drawing.current = true;
    ref.current!.setPointerCapture?.(e.pointerId);
    const g = ref.current!.getContext("2d")!;
    const [x, y] = pos(e);
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x + 0.1, y + 0.1);
    g.stroke();
  };
  const move = (e: React.PointerEvent) => {
    if (!drawing.current) return;
    const g = ref.current!.getContext("2d")!;
    const [x, y] = pos(e);
    g.lineTo(x, y);
    g.stroke();
    dirty.current = true;
  };
  const up = () => {
    if (!drawing.current) return;
    drawing.current = false;
    if (dirty.current) onChange(ref.current!.toDataURL("image/png"));
  };
  const clear = () => {
    const c = ref.current!;
    c.getContext("2d")!.clearRect(0, 0, c.width, c.height);
    dirty.current = false;
    onChange(null);
  };
  return (
    <div className="sigpad">
      <canvas ref={ref} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onPointerLeave={up} />
      {!value && <span className="sighint"><Icon n="pen" s={16} /> Store employee signs here</span>}
      <div className="sigfoot"><span>Store employee signature</span><button onClick={clear}>Clear</button></div>
    </div>
  );
}

/** Shows exactly the lines that go to the printer. */
// "Actual size" view: shows the receipt as wide as the real 80 mm paper.
// Phones differ, so the driver can match a bar to a bank card (85.6 mm) once.
const CARD_MM = 85.6;
const DEFAULT_PX_PER_MM = 96 / 25.4;
function readView() {
  try {
    const actual = localStorage.getItem("fm.actualSize") === "1";
    const px = Number(localStorage.getItem("fm.pxPerMm"));
    return { actual, pxPerMm: px > 1 ? px : DEFAULT_PX_PER_MM };
  } catch { return { actual: false, pxPerMm: DEFAULT_PX_PER_MM }; }
}
function writeView(v: { actual: boolean; pxPerMm: number }) {
  try { localStorage.setItem("fm.actualSize", v.actual ? "1" : "0"); localStorage.setItem("fm.pxPerMm", String(v.pxPerMm)); } catch { /* storage blocked */ }
  window.dispatchEvent(new Event("fm-view"));
}
function useView() {
  const [v, setV] = useState(readView);
  useEffect(() => { const f = () => setV(readView()); window.addEventListener("fm-view", f); return () => window.removeEventListener("fm-view", f); }, []);
  return [v, (n: Partial<typeof v>) => writeView({ ...v, ...n })] as const;
}
/** Set from Settings when the printer changes; default is the Brother RJ-4230B with 4 inch paper. */
function paperSize() {
  try {
    const v = JSON.parse(localStorage.getItem("fm.paper") ?? "null");
    if (v && v.printMm > 0 && v.paperMm > 0) return v as { printMm: number; paperMm: number };
  } catch { /* storage blocked */ }
  return { printMm: (788 / 203) * 25.4, paperMm: 102 };
}
export function setPaperSize(printMm: number, paperMm: number) {
  try { localStorage.setItem("fm.paper", JSON.stringify({ printMm, paperMm })); } catch { /* storage blocked */ }
  window.dispatchEvent(new Event("fm-view"));
}
let chRatio = 0;
function monoRatio() {
  if (!chRatio) {
    const c = document.createElement("canvas").getContext("2d");
    if (c) { c.font = '100px ui-monospace, "Courier New", monospace'; chRatio = c.measureText("0").width / 100; }
    if (!chRatio) chRatio = 0.6;
  }
  return chRatio;
}

export function ReceiptView({ lines }: { lines: RLine[] }) {
  const [v, set] = useView();
  const mm = v.pxPerMm;
  // 48 letters fill the printed width (72 mm on 80 mm paper, 98.6 mm on the Brother's 4 inch paper);
  // lines are 2.5 letters tall, like the printer.
  const { printMm, paperMm } = paperSize();
  const ch = printMm / 48, line = ch * (printMm > 75 ? 26 / 12 : 2.5); // Brother pictures use tighter lines
  const style = v.actual ? { width: paperMm * mm, maxWidth: "none", padding: `${3 * mm}px ${((paperMm - printMm) / 2) * mm}px`, fontSize: (ch * mm) / monoRatio(), lineHeight: (line * mm) + "px" } : undefined;
  return (
    <div className="rview">
      <div className="sizebar">
        <button className={"sizebtn" + (v.actual ? " on" : "")} onClick={() => set({ actual: !v.actual })} aria-pressed={v.actual}>
          {v.actual ? "Showing actual size" : "Show actual size"}
        </button>
      </div>
      {v.actual && (
        <div className="calib">
          <div className="cardbar" style={{ width: CARD_MM * mm }}>bank card width</div>
          <p className="small muted">Hold a bank card on the screen. If it isn't as wide as the green bar, tap − or + until it matches.</p>
          <div className="calrow">
            <button className="sizebtn" aria-label="Smaller" onClick={() => set({ pxPerMm: Math.max(1.5, mm * 0.98) })}>−</button>
            <button className="sizebtn" aria-label="Bigger" onClick={() => set({ pxPerMm: mm * 1.02 })}>+</button>
            <button className="sizebtn" onClick={() => set({ pxPerMm: DEFAULT_PX_PER_MM })}>Reset</button>
          </div>
        </div>
      )}
      <div className={v.actual ? "paperwrap actual" : "paperwrap"}>
        <div className="paper" role="document" style={style}>
          {lines.map((l, i) => {
            if (l.t === "rule") return <div key={i} className="pl">{l.ch.repeat(48)}</div>;
            if (l.t === "feed") return <div key={i} style={{ height: v.actual ? l.n * line * mm : l.n * 6 }} />;
            if (l.t === "image") return <div key={i} className={"pimg" + (l.logo ? " logo" : "")}><img src={l.dataUrl} alt={l.logo ? "FLOWERMAN" : "Signature"} /></div>;
            if (l.boldTo) return <div key={i} className={"pl a" + (l.align ?? "l")}><span className="b">{l.text.slice(0, l.boldTo)}</span>{l.text.slice(l.boldTo)}</div>;
            return <div key={i} className={"pl" + (l.bold ? " b" : "") + (l.big ? " big" : "") + " a" + (l.align ?? "l")}>{l.text || " "}</div>;
          })}
        </div>
      </div>
    </div>
  );
}

export function Bunny() {
  return (
    <svg viewBox="0 0 220 200" className="bunny" role="img" aria-label="A happy bunny hopping with a flower">
      <g className="hearts">
        <path className="h1" d="M40 60c-6-8-18-2-12 8l12 12 12-12c6-10-6-16-12-8z" fill="#f28da0" />
        <path className="h2" d="M176 48c-5-7-15-2-10 7l10 10 10-10c5-9-5-14-10-7z" fill="#f6b4c0" />
        <path className="h3" d="M190 100c-4-5-11-1-7 5l7 7 7-7c4-6-3-10-7-5z" fill="#f28da0" />
      </g>
      <ellipse className="shadow" cx="110" cy="188" rx="44" ry="7" fill="#d2e8da" />
      <g className="hop">
        <g className="ear-l"><ellipse cx="88" cy="40" rx="12" ry="34" fill="#fff" stroke="#123d26" strokeWidth="3" /><ellipse cx="88" cy="42" rx="5" ry="24" fill="#f6c1cc" /></g>
        <g className="ear-r"><ellipse cx="132" cy="40" rx="12" ry="34" fill="#fff" stroke="#123d26" strokeWidth="3" /><ellipse cx="132" cy="42" rx="5" ry="24" fill="#f6c1cc" /></g>
        <ellipse cx="110" cy="150" rx="42" ry="34" fill="#fff" stroke="#123d26" strokeWidth="3" />
        <circle cx="110" cy="100" r="36" fill="#fff" stroke="#123d26" strokeWidth="3" />
        <g className="blink"><circle cx="97" cy="96" r="4.5" fill="#123d26" /><circle cx="123" cy="96" r="4.5" fill="#123d26" /></g>
        <circle cx="90" cy="110" r="6" fill="#f6c1cc" /><circle cx="130" cy="110" r="6" fill="#f6c1cc" />
        <path d="M106 106 l4 4 l4 -4 z" fill="#d6455d" />
        <path d="M104 114 q6 6 12 0" stroke="#123d26" strokeWidth="2.5" fill="none" strokeLinecap="round" />
        <ellipse cx="92" cy="180" rx="14" ry="8" fill="#fff" stroke="#123d26" strokeWidth="3" />
        <ellipse cx="128" cy="180" rx="14" ry="8" fill="#fff" stroke="#123d26" strokeWidth="3" />
        <g className="flower">
          <path d="M146 158 q8 -24 6 -44" stroke="#1f5f3a" strokeWidth="4" fill="none" strokeLinecap="round" />
          <path d="M150 136 q12 -6 14 4 q-10 4 -14 -4z" fill="#2f8a52" />
          <circle cx="152" cy="108" r="11" fill="#d6455d" /><path d="M146 104 q6 -6 12 0 q-6 8 -12 0z" fill="#b8324a" />
        </g>
        <ellipse cx="146" cy="156" rx="9" ry="7" fill="#fff" stroke="#123d26" strokeWidth="3" />
      </g>
    </svg>
  );
}

export function Modal({ children }: { children: React.ReactNode }) {
  return <div className="askwrap"><div className="askbox">{children}</div></div>;
}
