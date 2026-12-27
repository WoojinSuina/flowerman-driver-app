/**
 * Brother RuggedJet RJ-4230B: raster mode (it does not understand ESC/POS).
 * From Brother's "Raster Command Reference" for RJ-2000/3000/4000 series:
 * 832 pins per line (104 bytes), 203 dpi, and the print area on each paper width:
 *   58 mm: 196 blank | 440 print | 196 blank
 *   80 mm: 128 blank | 576 print | 128 blank
 *  102 mm (4"): 22 blank | 788 print | 22 blank
 * Pure function: picture in, bytes out. No Bluetooth here.
 */
import type { Mono } from "./escpos";

export type BrotherPaper = 58 | 80 | 102;

export const BROTHER_PINS = 832;
const BYTES_PER_LINE = BROTHER_PINS / 8; // 104
export const BROTHER_AREA: Record<BrotherPaper, { left: number; width: number }> = {
  58: { left: 196, width: 440 },
  80: { left: 128, width: 576 },
  102: { left: 22, width: 788 },
};

const ESC = 0x1b;

export interface BrotherOptions {
  paper: BrotherPaper;
  /** Flip left-right, in case a printer turns out to read the bits the other way round. */
  mirror?: boolean;
}

/** One continuous-paper page with the whole picture. The picture should be BROTHER_AREA[paper].width wide. */
export function brotherRaster(img: Mono, o: BrotherOptions): Uint8Array {
  const area = BROTHER_AREA[o.paper];
  const lines = img.height;
  const head: number[] = [
    ...new Array(350).fill(0x00), // invalidate: clears anything half-sent before
    ESC, 0x40, // initialize
    ESC, 0x69, 0x61, 0x01, // switch to raster mode
    ESC, 0x69, 0x21, 0x01, // no automatic status messages (we don't read them)
    // print information: media type + width valid, continuous paper, width mm, length 0, line count, first page
    ESC, 0x69, 0x7a, 0x06, 0x0a, o.paper, 0x00, lines & 0xff, (lines >> 8) & 0xff, (lines >> 16) & 0xff, (lines >> 24) & 0xff, 0x00, 0x00,
    ESC, 0x69, 0x4d, 0x00, // various mode: no rotation, no peeler
    ESC, 0x69, 0x64, 0x00, 0x00, // no extra margin (the receipt has its own blank lines)
    0x4d, 0x00, // no compression
  ];
  const out = new Uint8Array(head.length + lines * (3 + BYTES_PER_LINE) + 1);
  out.set(head, 0);
  let p = head.length;
  const row = new Uint8Array(BYTES_PER_LINE);
  const w = Math.min(img.width, area.width);
  for (let y = 0; y < lines; y++) {
    row.fill(0);
    let ink = false;
    for (let x = 0; x < w; x++) {
      if (!img.px[y * img.width + x]) continue;
      ink = true;
      const pin = o.mirror ? BROTHER_PINS - 1 - (area.left + x) : area.left + x;
      row[pin >> 3] |= 0x80 >> (pin & 7);
    }
    if (!ink) { out[p++] = 0x5a; continue; } // blank line: one byte instead of 107
    out[p++] = 0x67; out[p++] = 0x00; out[p++] = BYTES_PER_LINE;
    out.set(row, p); p += BYTES_PER_LINE;
  }
  out[p++] = 0x1a; // print, then feed
  return out.slice(0, p);
}

export const isBrotherName = (name: string) => /^RJ-|brother|ruggedjet/i.test(name);
