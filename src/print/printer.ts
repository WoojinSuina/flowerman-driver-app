/**
 * Sends receipts to the Bluetooth printer.
 * On the Android app: Bluetooth Classic (serial) through the Capacitor plugin.
 * In a web browser (demo): nothing is sent; the receipt is shown on screen instead.
 */
import { Capacitor } from "@capacitor/core";
import { BluetoothSerial } from "@e-is/capacitor-bluetooth-serial";
import type { Invoice } from "../domain/types";
import { receiptLines } from "./receipt";
import { encode, chunks, type Mono } from "./escpos";
import { toMono } from "./raster";

export interface PrinterChoice { address: string; name: string }

export const canPrint = () => Capacitor.isNativePlatform();

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function findPrinters(): Promise<PrinterChoice[]> {
  if (!canPrint()) return [];
  const st = await BluetoothSerial.isEnabled();
  if (!st.enabled) await BluetoothSerial.enable();
  const { devices } = await BluetoothSerial.scan();
  return devices
    .filter((d) => d.address)
    .map((d) => ({ address: d.address, name: d.name || d.address }))
    .sort((a, b) => Number(/rp|rongta|printer|pos/i.test(b.name)) - Number(/rp|rongta|printer|pos/i.test(a.name)));
}

async function ensureConnected(address: string) {
  const { connected } = await BluetoothSerial.isConnected({ address }).catch(() => ({ connected: false }));
  if (connected) return;
  try {
    await BluetoothSerial.connect({ address });
  } catch {
    // Some cheap printers only accept the "insecure" RFCOMM connection.
    await BluetoothSerial.connectInsecure({ address });
  }
}

export async function invoiceBytes(invoices: Invoice[]): Promise<Uint8Array> {
  const images = new Map<string, Mono>();
  const parts: Uint8Array[] = [];
  for (const inv of invoices) {
    const lines = receiptLines(inv);
    for (const l of lines) if (l.t === "image" && !images.has(l.dataUrl)) images.set(l.dataUrl, await toMono(l.dataUrl, l.logo ? 440 : 384, l.logo ? 96 : 140));
    parts.push(encode(lines, images));
  }
  const all = new Uint8Array(parts.reduce((t, p) => t + p.length, 0));
  let o = 0;
  for (const p of parts) all.set(p, o), (o += p.length);
  return all;
}

export class PrintError extends Error {}

/** Prints the invoices in order. Throws PrintError with a plain-English message on failure. */
export async function printInvoices(invoices: Invoice[], printer: PrinterChoice | null): Promise<"printed" | "screen"> {
  if (!canPrint()) {
    await sleep(900);
    return "screen";
  }
  if (!printer) throw new PrintError("No printer is set up. Open Settings and pick the printer.");
  const bytes = await invoiceBytes(invoices);
  try {
    await ensureConnected(printer.address);
  } catch {
    throw new PrintError("Can't reach the printer. Make sure it is turned on and close to the phone, then try again.");
  }
  try {
    for (const c of chunks(bytes)) {
      await BluetoothSerial.write({ address: printer.address, value: Array.from(c) });
      await sleep(25);
    }
  } catch {
    throw new PrintError("The printer stopped while printing. Check the paper and try Reprint.");
  }
  return "printed";
}

export async function testPrint(printer: PrinterChoice) {
  const bytes = encode([
    { t: "text", text: "FLOWER MAN", align: "c", big: true, bold: true },
    { t: "text", text: "Printer test - it works!", align: "c" },
    { t: "rule", ch: "-" },
    { t: "text", text: "123456789012345678901234567890123456789012345678" },
    { t: "feed", n: 4 },
  ]);
  await ensureConnected(printer.address);
  await BluetoothSerial.write({ address: printer.address, value: Array.from(bytes) });
}
