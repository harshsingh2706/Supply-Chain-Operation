const usdFmt = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
const usd2Fmt = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 });
const compactFmt = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", notation: "compact", maximumFractionDigits: 1 });

export const usd = (n: number | null | undefined) => (n == null ? "-" : usdFmt.format(n));
export const usd2 = (n: number | null | undefined) => (n == null ? "-" : usd2Fmt.format(n));
export const usdCompact = (n: number | null | undefined) => (n == null ? "-" : compactFmt.format(n));
export const num = (n: number | null | undefined, digits = 0) =>
  n == null ? "-" : n.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
export const pct = (n: number | null | undefined, digits = 1) => (n == null ? "-" : `${num(n, digits)}%`);
export const hrs = (n: number | null | undefined, digits = 1) => (n == null ? "-" : `${num(n, digits)} h`);
export const shortDate = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "2-digit", timeZone: "UTC" }) : "-";
export const dateTime = (iso: string | null | undefined) =>
  iso
    ? new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "UTC" })
    : "-";
export const signed = (n: number, digits = 1) => `${n > 0 ? "+" : ""}${num(n, digits)}`;
