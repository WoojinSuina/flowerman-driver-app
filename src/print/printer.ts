/**
 * Sends receipts to the Bluetooth printer.
 * On the Android app: Bluetooth Classic (serial) through the Capacitor plugin.
 * In a web browser (demo): nothing is sent; the receipt is shown on screen instead.
 *
 * Two kinds of printer:
 *  - "brother": Brother RuggedJet RJ-4230B. Takes pictures only (raster mode), so each receipt is drawn first.
 *  - "escpos": ordinary 80 mm receipt printers such as the Rongta RPP300.
 */
import { Capacitor } from "@capacitor/core";
import { BluetoothSerial } from "@e-is/capacitor-bluetooth-serial";
import type { Invoice } from "../domain/types";
import { receiptLines, type RLine } from "./receipt";
import { encode, chunks, type Mono } from "./escpos";
import { toMono } from "./raster";
import { BROTHER_AREA, brotherRaster, isBrotherName, type BrotherPaper } from "./brother";
import { renderReceipt } from "./render";

export type PrinterKind = "brother" | "escpos";
export interface PrinterChoice {
  address: string;
  name: string;
  /** Older saved printers have no kind: guessed from the name. */
  kind?: PrinterKind;
  /** Brother paper width in mm. 102 = 4 inch rolls. */
  paper?: BrotherPaper;
  mirror?: boolean;
}

export const printerKind = (p: Pick<PrinterChoice, "name" | "kind">): PrinterKind => p.kind ?? (isBrotherName(p.name) ? "brother" : "escpos");
export const paperOf = (p: PrinterChoice): BrotherPaper => p.paper ?? 102;
/** Printed width in mm, for the "actual size" preview. */
export const printWidthMm = (p: PrinterChoice | null) =>
  !p || printerKind(p) === "brother" ? (BROTHER_AREA[p ? paperOf(p) : 102].width / 203) * 25.4 : 72;
/** Paper width in mm, for the "actual size" preview. No printer yet: the Brother's 4 inch paper. */
export const paperWidthMm = (p: PrinterChoice | null) => (!p || printerKind(p) === "brother" ? (p ? paperOf(p) : 102) : 80);

export const canPrint = () => Capacitor.isNativePlatform();

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class PrintError extends Error {}

/** Bluetooth must be on, and Android 12+ asks once to allow "Nearby devices". */
async function bluetoothReady() {
  let on = false;
  try { on = (await BluetoothSerial.isEnabled()).enabled; } catch { /* asked below */ }
  if (!on) {
    // Android 13+ can't switch Bluetooth on for an app; older versions can.
    try { on = (await BluetoothSerial.enable()).enabled; } catch { /* ignore */ }
  }
  return on;
}

export async function findPrinters(): Promise<PrinterChoice[]> {
  if (!canPrint()) return [];
  await bluetoothReady();
  let devices: { address: string; name?: string }[];
  try {
    ({ devices } = await BluetoothSerial.scan());
  } catch {
    throw new PrintError("Turn on Bluetooth on the phone, and allow FLOWERMAN to find \"Nearby devices\" when the phone asks.");
  }
  const score = (n: string) => (isBrotherName(n) ? 2 : /rp|rongta|printer|pos/i.test(n) ? 1 : 0);
  return devices
    .filter((d) => d.address)
    .map((d) => ({ address: d.address, name: d.name || d.address }))
    .sort((a, b) => score(b.name) - score(a.name))
    .map((d) => ({ ...d, kind: printerKind(d) }));
}

async function ensureConnected(address: string) {
  const { connected } = await BluetoothSerial.isConnected({ address }).catch(() => ({ connected: false }));
  if (connected) return;
  try {
    await BluetoothSerial.connect({ address });
  } catch {
    // Some printers only accept the "insecure" connection.
    await BluetoothSerial.connectInsecure({ address });
  }
}

async function linesToBytes(all: RLine[][], printer: PrinterChoice): Promise<Uint8Array> {
  const parts: Uint8Array[] = [];
  if (printerKind(printer) === "brother") {
    const paper = paperOf(printer);
    for (const lines of all) parts.push(brotherRaster(await renderReceipt(lines, BROTHER_AREA[paper].width), { paper, mirror: printer.mirror }));
  } else {
    const images = new Map<string, Mono>();
    for (const lines of all) {
      for (const l of lines) if (l.t === "image" && !images.has(l.dataUrl)) images.set(l.dataUrl, await toMono(l.dataUrl, l.logo ? 440 : 384, l.logo ? 96 : 140));
      parts.push(encode(lines, images));
    }
  }
  const out = new Uint8Array(parts.reduce((t, p) => t + p.length, 0));
  let o = 0;
  for (const p of parts) out.set(p, o), (o += p.length);
  return out;
}

export const invoiceBytes = (invoices: Invoice[], printer: PrinterChoice) => linesToBytes(invoices.map((i) => receiptLines(i)), printer);

async function send(printer: PrinterChoice, bytes: Uint8Array) {
  if (!(await bluetoothReady())) throw new PrintError("Bluetooth is off. Turn it on in the phone's quick settings, then try again.");
  try {
    await ensureConnected(printer.address);
  } catch {
    throw new PrintError("Can't reach the printer. Make sure it is turned on and close to the phone, then try again.");
  }
  // Brother pictures are big (about 100 KB a receipt), so bigger pieces; the ESC/POS printer gets small ones.
  const brother = printerKind(printer) === "brother";
  try {
    for (const c of chunks(bytes, brother ? 2048 : 512)) {
      await BluetoothSerial.write({ address: printer.address, value: Array.from(c) });
      await sleep(brother ? 5 : 25);
    }
  } catch {
    throw new PrintError("The printer stopped while printing. Check the paper and the battery, then try Reprint.");
  }
}

/** Prints the invoices in order. Throws PrintError with a plain-English message on failure. */
export async function printInvoices(invoices: Invoice[], printer: PrinterChoice | null): Promise<"printed" | "screen"> {
  if (!canPrint()) {
    await sleep(900);
    return "screen";
  }
  if (!printer) throw new PrintError("No printer is set up. Open Settings and pick the printer.");
  await send(printer, await invoiceBytes(invoices, printer));
  return "printed";
}

/** Test page. The LEFT/RIGHT words show at once if the picture comes out mirrored. */
export const TEST_LINES: RLine[] = [
  { t: "text", text: "FLOWERMAN", align: "c", big: true, bold: true },
  { t: "text", text: "Printer test - it works!", align: "c" },
  { t: "rule", ch: "-" },
  { t: "text", text: "LEFT" + " ".repeat(39) + "RIGHT" },
  { t: "text", text: "123456789012345678901234567890123456789012345678" },
  { t: "text", text: "Rose                $3.99   $2.79    6    $16.74", boldTo: 16 },
  { t: "rule", ch: "=" },
  { t: "feed", n: 4 },
];

export async function testPrint(printer: PrinterChoice) {
  await send(printer, await linesToBytes([TEST_LINES], printer));
}
