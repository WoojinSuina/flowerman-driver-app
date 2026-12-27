import { describe, expect, it } from "vitest";
import { brotherRaster, BROTHER_AREA, isBrotherName } from "../src/print/brother";

const img = (w: number, h: number, ink: (x: number, y: number) => boolean) => {
  const px = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) px[y * w + x] = ink(x, y) ? 1 : 0;
  return { width: w, height: h, px };
};
const find = (b: Uint8Array, seq: number[]) => {
  outer: for (let i = 0; i <= b.length - seq.length; i++) { for (let j = 0; j < seq.length; j++) if (b[i + j] !== seq[j]) continue outer; return i; }
  return -1;
};

describe("Brother RJ-4230B raster", () => {
  const w = BROTHER_AREA[102].width;
  const pic = img(w, 3, (x, y) => y === 1 && x === 0); // one dot, left edge, middle line
  const b = brotherRaster(pic, { paper: 102 });

  it("starts with invalidate, initialize and raster mode", () => {
    expect(Array.from(b.slice(0, 350)).every((v) => v === 0)).toBe(true);
    expect(Array.from(b.slice(350, 356))).toEqual([0x1b, 0x40, 0x1b, 0x69, 0x61, 0x01]);
  });
  it("sends print information for 4 inch continuous paper and the line count", () => {
    const i = find(b, [0x1b, 0x69, 0x7a]);
    expect(Array.from(b.slice(i + 3, i + 13))).toEqual([0x06, 0x0a, 102, 0, 3, 0, 0, 0, 0, 0]);
  });
  it("blank lines are one Z byte, ink lines are g 00 104 + 104 bytes, and ends with print+feed", () => {
    const i = find(b, [0x1b, 0x69, 0x64, 0, 0, 0x4d, 0x00]) + 7;
    expect(b[i]).toBe(0x5a);
    expect(Array.from(b.slice(i + 1, i + 4))).toEqual([0x67, 0x00, 104]);
    const row = b.slice(i + 4, i + 4 + 104);
    // 22 blank pins on the left of 4 inch paper: dot 0 is pin 22 -> byte 2, bit 6
    expect(row[2]).toBe(0x80 >> 6);
    expect(Array.from(row).filter((v) => v).length).toBe(1);
    expect(b[i + 4 + 104]).toBe(0x5a);
    expect(b[b.length - 1]).toBe(0x1a);
    expect(b.length).toBe(i + 4 + 104 + 2);
  });
  it("mirror puts the dot on the right side", () => {
    const m = brotherRaster(pic, { paper: 102, mirror: true });
    const i = find(m, [0x67, 0x00, 104]) + 3;
    const pin = 831 - 22;
    expect(m[i + (pin >> 3)]).toBe(0x80 >> (pin & 7));
  });
  it("80 mm paper uses the middle 576 pins", () => {
    const p80 = brotherRaster(img(576, 1, (x) => x === 575), { paper: 80 });
    const i = find(p80, [0x67, 0x00, 104]) + 3;
    const pin = 128 + 575;
    expect(p80[i + (pin >> 3)]).toBe(0x80 >> (pin & 7));
  });
  it("knows Brother names", () => {
    expect(isBrotherName("RJ-4230B5182")).toBe(true);
    expect(isBrotherName("RPP300")).toBe(false);
  });
});
