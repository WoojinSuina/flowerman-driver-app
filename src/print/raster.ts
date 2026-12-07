import type { Mono } from "./escpos";

/** Signature PNG (dark ink on transparent/white) -> cropped 1-bit image for the printer. */
export async function toMono(dataUrl: string, maxWidth = 384, maxHeight = 140): Promise<Mono> {
  const img = await new Promise<HTMLImageElement>((res, rej) => {
    const i = new Image();
    i.onload = () => res(i);
    i.onerror = rej;
    i.src = dataUrl;
  });
  const c = document.createElement("canvas");
  c.width = img.naturalWidth;
  c.height = img.naturalHeight;
  const g = c.getContext("2d")!;
  g.drawImage(img, 0, 0);
  const d = g.getImageData(0, 0, c.width, c.height).data;
  const ink = (x: number, y: number) => {
    const k = (y * c.width + x) * 4;
    const a = d[k + 3] / 255;
    const lum = (0.299 * d[k] + 0.587 * d[k + 1] + 0.114 * d[k + 2]) * a + 255 * (1 - a);
    return lum < 140;
  };
  let x0 = c.width, y0 = c.height, x1 = -1, y1 = -1;
  for (let y = 0; y < c.height; y++)
    for (let x = 0; x < c.width; x++)
      if (ink(x, y)) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  if (x1 < 0) return { width: 8, height: 1, px: new Uint8Array(8) };
  const pad = 4;
  x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad); x1 = Math.min(c.width - 1, x1 + pad); y1 = Math.min(c.height - 1, y1 + pad);
  const sw = x1 - x0 + 1, sh = y1 - y0 + 1;
  const scale = Math.min(maxWidth / sw, maxHeight / sh, 1);
  const w = Math.max(8, Math.round(sw * scale)), h = Math.max(1, Math.round(sh * scale));
  const o = document.createElement("canvas");
  o.width = w; o.height = h;
  const og = o.getContext("2d")!;
  og.fillStyle = "#fff";
  og.fillRect(0, 0, w, h);
  og.drawImage(c, x0, y0, sw, sh, 0, 0, w, h);
  const od = og.getImageData(0, 0, w, h).data;
  const px = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) px[i] = 0.299 * od[i * 4] + 0.587 * od[i * 4 + 1] + 0.114 * od[i * 4 + 2] < 160 ? 1 : 0;
  return { width: w, height: h, px };
}
