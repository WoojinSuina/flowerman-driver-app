/** Small .xlsx reader (values only), so store lists are read in the browser without a big library. */
import type { Cell, Sheets } from "../domain/storeList";

async function unzip(buf: ArrayBuffer) {
  const v = new DataView(buf), td = new TextDecoder();
  let e = buf.byteLength - 22;
  while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error("This isn't an Excel (.xlsx) file.");
  const files = new Map<string, () => Promise<string>>();
  let p = v.getUint32(e + 16, true);
  for (let i = v.getUint16(e + 10, true); i > 0; i--) {
    const method = v.getUint16(p + 10, true), size = v.getUint32(p + 20, true), n = v.getUint16(p + 28, true), at = v.getUint32(p + 42, true);
    const name = td.decode(new Uint8Array(buf, p + 46, n));
    files.set(name, async () => {
      const from = at + 30 + v.getUint16(at + 26, true) + v.getUint16(at + 28, true);
      const raw = new Blob([new Uint8Array(buf, from, size)]);
      return method === 0 ? raw.text() : new Response(raw.stream().pipeThrough(new DecompressionStream("deflate-raw"))).text();
    });
    p += 46 + n + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
  }
  return files;
}

const els = (n: Document | Element, tag: string) => Array.from(n.getElementsByTagNameNS("*", tag));
/** Text of a cell or shared string, without phonetic hints. */
const text = (n: Element) => els(n, "t").filter((t) => (t.parentNode as Element | null)?.localName !== "rPh").map((t) => t.textContent ?? "").join("");
const column = (ref: string) => [...ref.replace(/\d+$/, "")].reduce((a, c) => a * 26 + c.charCodeAt(0) - 64, 0) - 1;

export async function readXlsx(buf: ArrayBuffer): Promise<Sheets> {
  const files = await unzip(buf);
  const xml = async (name: string) => { const f = files.get(name); return f ? new DOMParser().parseFromString(await f(), "application/xml") : null; };
  const book = await xml("xl/workbook.xml"), rels = await xml("xl/_rels/workbook.xml.rels"), ss = await xml("xl/sharedStrings.xml");
  if (!book || !rels) throw new Error("This isn't an Excel (.xlsx) file.");
  const shared = ss ? els(ss, "si").map(text) : [];
  const target = new Map(els(rels, "Relationship").map((r) => [r.getAttribute("Id"), r.getAttribute("Target") ?? ""]));
  const out: Sheets = {};
  for (const s of els(book, "sheet")) {
    const rid = Array.from(s.attributes).find((a) => a.localName === "id")?.value ?? "";
    const t = target.get(rid) ?? "";
    const doc = await xml(t.startsWith("/") ? t.slice(1) : "xl/" + t);
    if (!doc) continue;
    const rows: Cell[][] = [];
    for (const c of els(doc, "c")) {
      const ref = c.getAttribute("r") ?? "", type = c.getAttribute("t"), val = els(c, "v")[0]?.textContent ?? null;
      const cell: Cell = type === "inlineStr" ? text(c) : val === null ? null : type === "s" ? shared[Number(val)] ?? "" : type === "str" || type === "e" || type === "b" ? val : Number(val);
      const y = Number(ref.match(/\d+$/)?.[0]) - 1, x = column(ref);
      if (!(y >= 0) || x < 0) continue;
      (rows[y] ??= [])[x] = cell;
    }
    out[s.getAttribute("name") ?? ""] = Array.from(rows, (r) => Array.from(r ?? [], (c) => c ?? null));
  }
  return out;
}
