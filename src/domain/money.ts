import type { Cents } from "./types";

export const money = (c: Cents): string =>
  (c < 0 ? "-" : "") + "$" + (Math.abs(c) / 100).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ",");

/** "$12.5" / "12.50" / "12" -> 1250. Returns null when it isn't a money amount. */
export const parseMoney = (s: string): Cents | null => {
  const t = s.trim().replace(/^\$/, "").replace(/,/g, "");
  if (!/^\d*(\.\d{0,2})?$/.test(t) || t === "" || t === ".") return null;
  const [d, f = ""] = t.split(".");
  return Number(d || 0) * 100 + Number((f + "00").slice(0, 2));
};

export const todayISO = (d = new Date()): string => {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

/** 2026-12-07 -> 12/07/2026, as on the paper invoices. */
export const usDate = (iso: string): string => {
  const [y, m, d] = iso.split("-");
  return `${m}/${d}/${y}`;
};
