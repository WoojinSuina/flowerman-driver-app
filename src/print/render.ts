/**
 * Draws a receipt as one black-and-white picture, for printers that only take pictures
 * (Brother RJ-4230B raster mode). Same 48-column layout as the ESC/POS receipt, scaled to the paper:
 * on 4" paper every letter is about 1.4 times bigger than on 80 mm paper.
 * Runs in the app's web view (uses a canvas).
 */
import type { RLine } from "./receipt";
import { WIDTH } from "./receipt";
import type { Mono } from "./escpos";
import { toMono } from "./raster";

/** Sizes on the 80 mm ESC/POS printer (576 dots): 12-dot letters on 30-dot lines. */
const BASE = 576;

export async function renderReceipt(lines: RLine[], width: number): Promise<Mono> {
  const k = width / BASE;
  const cw = width / WIDTH; // dots per letter
  const lh = Math.round(26 * k); // dots per line (a little tighter than the 30 of ESC/POS printers, to save paper)
  const imgs = new Map<string, Mono>();
  for (const l of lines) if (l.t === "image" && !imgs.has(l.dataUrl))
    imgs.set(l.dataUrl, await toMono(l.dataUrl, Math.round((l.logo ? 576 : 384) * k), Math.round((l.logo ? 64 : 140) * k)));

  // 1) layout
  type Row = { y: number; h: number; l: RLine };
  const rows: Row[] = [];
  let y = Math.round(8 * k);
  for (const l of lines) {
    const h = l.t === "feed" ? l.n * lh : l.t === "image" ? (imgs.get(l.dataUrl)?.height ?? 3 * lh) + Math.round(6 * k) : l.t === "text" && l.big ? lh * 2 : lh;
    rows.push({ y, h, l });
    y += h;
  }
  const height = y;

  // 2) text on a canvas, one letter per column so the columns line up exactly like the printer's
  const c = document.createElement("canvas");
  c.width = width;
  c.height = height;
  const g = c.getContext("2d")!;
  g.fillStyle = "#fff";
  g.fillRect(0, 0, width, height);
  g.fillStyle = "#000";
  g.textBaseline = "middle";
  g.textAlign = "center";
  const family = '"Droid Sans Mono", "Roboto Mono", "DejaVu Sans Mono", "Courier New", monospace';
  g.font = `100px ${family}`;
  const ratio = g.measureText("M").width / 100 || 0.6;
  const fontFor = (cell: number, line: number, bold: boolean) => `${bold ? "bold " : ""}${Math.min((cell * 0.98) / ratio, line * 0.8).toFixed(1)}px ${family}`;
  const draw = (text: string, row: Row, opts: { align?: "l" | "c" | "r"; bold?: boolean; big?: boolean; boldTo?: number }) => {
    const cell = opts.big ? cw * 2 : cw;
    const cols = opts.big ? WIDTH / 2 : WIDTH;
    const t = text.slice(0, cols);
    const start = opts.align === "c" ? Math.floor((cols - t.length) / 2) : opts.align === "r" ? cols - t.length : 0;
    for (let i = 0; i < t.length; i++) {
      if (t[i] === " ") continue;
      g.font = fontFor(cell, row.h, !!opts.bold || (opts.boldTo !== undefined && i < opts.boldTo));
      g.fillText(t[i], (start + i + 0.5) * cell, row.y + row.h / 2);
    }
  };
  for (const r of rows) {
    const l = r.l;
    if (l.t === "rule") draw(l.ch.repeat(WIDTH), r, {});
    else if (l.t === "text") draw(l.text, r, l);
  }

  // 3) black and white, then the logo and signature on top
  const d = g.getImageData(0, 0, width, height).data;
  const px = new Uint8Array(width * height);
  for (let i = 0; i < px.length; i++) px[i] = d[i * 4] < 128 ? 1 : 0;
  for (const r of rows) {
    if (r.l.t !== "image") continue;
    const m = imgs.get(r.l.dataUrl);
    if (!m) continue;
    const x0 = Math.max(0, Math.floor((width - m.width) / 2));
    for (let yy = 0; yy < m.height && r.y + yy < height; yy++)
      for (let xx = 0; xx < m.width && x0 + xx < width; xx++)
        if (m.px[yy * m.width + xx]) px[(r.y + yy) * width + x0 + xx] = 1;
  }
  return { width, height, px };
}
