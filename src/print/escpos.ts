/**
 * ESC/POS commands for the Rongta RPP300 (and most 80mm thermal printers).
 * Pure functions: lines in, bytes out. No Bluetooth here.
 */
import type { RLine } from "./receipt";
import { WIDTH } from "./receipt";

/** A 1-bit image, row-major, 1 = black. Width is padded to a multiple of 8 by the encoder. */
export interface Mono {
  width: number;
  height: number;
  /** length = width * height, values 0/1 */
  px: Uint8Array;
}

const ESC = 0x1b, GS = 0x1d, LF = 0x0a;

export const CMD = {
  init: [ESC, 0x40],
  codePage437: [ESC, 0x74, 0x00],
  align: (a: "l" | "c" | "r") => [ESC, 0x61, a === "l" ? 0 : a === "c" ? 1 : 2],
  bold: (on: boolean) => [ESC, 0x45, on ? 1 : 0],
  size: (big: boolean) => [GS, 0x21, big ? 0x11 : 0x00], // double width + height
  feed: (n: number) => [ESC, 0x64, Math.max(0, Math.min(255, n))],
};

const text = (s: string) => Array.from(s, (ch) => {
  const c = ch.charCodeAt(0);
  return c >= 0x20 && c < 0x7f ? c : 0x3f; // '?'
});

/** GS v 0: print a raster bit image. */
export function raster(img: Mono): number[] {
  const bytesPerRow = Math.ceil(img.width / 8);
  const out = [GS, 0x76, 0x30, 0x00, bytesPerRow & 0xff, (bytesPerRow >> 8) & 0xff, img.height & 0xff, (img.height >> 8) & 0xff];
  for (let y = 0; y < img.height; y++) {
    for (let bx = 0; bx < bytesPerRow; bx++) {
      let b = 0;
      for (let bit = 0; bit < 8; bit++) {
        const x = bx * 8 + bit;
        if (x < img.width && img.px[y * img.width + x]) b |= 0x80 >> bit;
      }
      out.push(b);
    }
  }
  return out;
}

export function encode(lines: RLine[], images: Map<string, Mono> = new Map()): Uint8Array {
  const out: number[] = [...CMD.init, ...CMD.codePage437];
  for (const l of lines) {
    if (l.t === "rule") {
      out.push(...CMD.align("l"), ...CMD.bold(false), ...CMD.size(false), ...text(l.ch.repeat(WIDTH)), LF);
    } else if (l.t === "feed") {
      out.push(...CMD.feed(l.n));
    } else if (l.t === "image") {
      const img = images.get(l.dataUrl);
      if (img) out.push(...CMD.align("c"), ...raster(img), LF, ...CMD.align("l"));
      else out.push(LF, LF, LF);
    } else if (l.boldTo) {
      out.push(...CMD.align(l.align ?? "l"), ...CMD.size(!!l.big), ...CMD.bold(true), ...text(l.text.slice(0, l.boldTo)), ...CMD.bold(!!l.bold), ...text(l.text.slice(l.boldTo)), LF);
    } else {
      out.push(...CMD.align(l.align ?? "l"), ...CMD.bold(!!l.bold), ...CMD.size(!!l.big), ...text(l.text), LF);
    }
  }
  out.push(...CMD.bold(false), ...CMD.size(false), ...CMD.align("l"));
  return Uint8Array.from(out);
}

/** Bluetooth Classic links on cheap printers drop data if it comes too fast: send in small pieces. */
export function chunks(bytes: Uint8Array, size = 512): Uint8Array[] {
  const out: Uint8Array[] = [];
  for (let i = 0; i < bytes.length; i += size) out.push(bytes.subarray(i, i + size));
  return out;
}
