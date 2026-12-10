// Formattazione condivisa (it-IT). Verde/rosso solo per P&L e stati (regole di UI in CLAUDE.md).

const COLOR_POS = "#15803d";
const COLOR_NEG = "#b91c1c";
const COLOR_NEUTRAL = "var(--text-secondary)";

/** Importo in dollari intero con segno esplicito: +1.234 / −56 / 0. */
export function money(n: number): string {
  const sign = n > 0 ? "+" : n < 0 ? "−" : "";
  return sign + Math.round(Math.abs(n)).toLocaleString("it-IT");
}

/** Importo in dollari intero senza segno forzato: 94.980. */
export function usd(n: number): string {
  return `${Math.round(n).toLocaleString("it-IT")} $`;
}

/** Numero decimale in formato it-IT con d cifre. */
export function dec(n: number, d: number): string {
  return n.toLocaleString("it-IT", { minimumFractionDigits: d, maximumFractionDigits: d });
}

/** Percentuale con segno: +0,41% / −1,2%. */
export function pct(n: number, d = 1): string {
  return `${n > 0 ? "+" : n < 0 ? "−" : ""}${dec(Math.abs(n), d)}%`;
}

/** Colore semantico per un valore di P&L. */
export function pnlColor(n: number): string {
  return n > 0 ? COLOR_POS : n < 0 ? COLOR_NEG : COLOR_NEUTRAL;
}

/** Data ISO (YYYY-MM-DD) in formato breve italiano: 10 dic 2026. */
export function dateIt(iso: string | null | undefined, withYear = true): string {
  if (!iso) return "—";
  const d = new Date(`${iso.slice(0, 10)}T12:00:00Z`);
  return d.toLocaleDateString("it-IT", { day: "numeric", month: "short", ...(withYear ? { year: "numeric" } : {}), timeZone: "UTC" });
}

/** Nomi leggibili degli ETF del portafoglio. */
export const ETF_NAMES: Record<string, string> = {
  SPY: "S&P 500",
  QQQ: "Nasdaq 100",
  IWM: "Small cap USA",
  EFA: "Sviluppati ex-USA",
  EEM: "Mercati emergenti",
  VNQ: "Immobiliare USA",
  TLT: "Treasury 20+ anni",
  IEF: "Treasury 7-10 anni",
  LQD: "Obbligazioni societarie",
  GLD: "Oro",
  DBC: "Materie prime",
  UUP: "Dollaro USA",
  BIL: "T-bill (liquidità)",
};
