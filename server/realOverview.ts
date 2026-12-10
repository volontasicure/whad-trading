// Fotografia del conto reale per la UI (dal 10/12/2026, pulizia della app): un'unica lettura che mette insieme
// conto Alpaca, posizioni sul broker, righe di real_positions, curva dell'equity, interruttore e stato del
// portafoglio ETF. Sostituisce le letture sparse di /api/broker/{positions,pnl,executions,status},
// /api/lab/positions e /api/market/quotes, pensate per le tre strategie intraday ormai spente.
// La parte di raggruppamento (buildOverview) è pura; il resto è I/O.

import { alpacaFetch } from "./alpaca.js";
import { db } from "./db.js";
import { MAX_HOLD_SESSIONS, sessionDateOf } from "./pairsTimeStop.js";
import { readTradingControl } from "./realControl.js";
import { MAX_TOTAL_GROSS, REAL_CORE_STRATEGY_ID } from "./realCore.js";
import { ALL_SYMBOLS } from "./trendEtf.js";

/** Ripristino dei risultati (scripts/reset-results.ts): "da inizio" nella app parte dalla chiusura di questa seduta. */
export const RESET_DATE = "2026-12-07";

const ETF_SET = new Set(ALL_SYMBOLS);

export interface BrokerPosition {
  symbol: string;
  qty: number; // con segno: negativo = short
  avgPrice: number;
  lastPrice: number;
  marketValue: number; // con segno
  unrealized: number;
}

export interface DbRow {
  id: number;
  strategyId: string;
  symbol: string;
  side: "LONG" | "SHORT";
  qty: number;
  entryPrice: number;
  entryTime: string;
  exitPrice: number | null;
  exitTime: string | null;
  realizedPnl: number | null;
  exitReason: string | null;
  pairKey: string | null;
  status: "open" | "closed";
}

export interface OverviewEtf {
  symbol: string;
  qty: number;
  avgPrice: number;
  lastPrice: number;
  value: number;
  weightPct: number;
  unrealized: number;
}

export interface OverviewLeg {
  symbol: string;
  side: "LONG" | "SHORT";
  qty: number;
  entryPrice: number;
  lastPrice: number | null;
  unrealized: number;
}

export interface OverviewPair {
  pairKey: string;
  label: string;
  legs: OverviewLeg[];
  entryDate: string;
  sessionsHeld: number;
  maxSessions: number;
  /** Ultima seduta possibile: a fine di questa seduta lo stop a tempo chiude la coppia (se non è uscita prima). */
  expiryDate: string | null;
  unrealized: number;
  gross: number;
}

export interface OverviewTrade {
  /** Data di chiusura (seduta). */
  date: string;
  strategy: "pairs" | "etf" | "altro";
  label: string;
  reason: string;
  realized: number;
}

export interface RealOverview {
  asOf: string;
  marketOpen: boolean | null;
  equity: number;
  lastEquity: number;
  dayChange: number;
  baseline: { date: string; equity: number | null };
  sinceReset: number | null;
  history: { date: string; equity: number }[];
  grossPct: number;
  maxGrossPct: number;
  etfPct: number;
  pairsGrossPct: number;
  etf: OverviewEtf[];
  pairs: OverviewPair[];
  /** Posizioni sul broker che non corrispondono a nessuna riga aperta né a un ETF (anomalia da guardare). */
  unmatched: BrokerPosition[];
  closed: OverviewTrade[];
  control: { entriesSuspended: boolean; updatedAt: string | null };
  core: { lastRebalanceDate: string | null; nextRebalanceDate: string | null };
}

const REASON_LABEL: Record<string, string> = {
  exit_target: "rientro dello spread",
  target: "rientro dello spread",
  stop: "stop (spread oltre soglia)",
  max_hold_days: "stop a tempo (40 sedute)",
  orphan_leg: "gamba rimasta sola",
  rebalance: "ribilanciamento mensile",
  eod: "chiusura di fine giornata",
};
export const reasonLabel = (r: string | null) => (r ? (REASON_LABEL[r] ?? r.replace(/_/g, " ")) : "—");

/** Pura: raggruppa posizioni broker + righe DB in ETF, coppie, anomalie e operazioni chiuse. */
export function buildOverview(input: {
  equity: number;
  brokerPositions: BrokerPosition[];
  rows: DbRow[];
  sessionDates: string[];
  todayIso: string;
}): Pick<RealOverview, "etf" | "pairs" | "unmatched" | "closed" | "etfPct" | "pairsGrossPct" | "grossPct"> {
  const { equity, brokerPositions, rows, sessionDates, todayIso } = input;
  const bySymbol = new Map(brokerPositions.map((p) => [p.symbol, p]));
  const open = rows.filter((r) => r.status === "open");

  const etf: OverviewEtf[] = brokerPositions
    .filter((p) => ETF_SET.has(p.symbol))
    .map((p) => ({ symbol: p.symbol, qty: p.qty, avgPrice: p.avgPrice, lastPrice: p.lastPrice, value: p.marketValue, weightPct: equity > 0 ? (p.marketValue / equity) * 100 : 0, unrealized: p.unrealized }))
    .sort((a, b) => (a.symbol === "BIL" ? 1 : b.symbol === "BIL" ? -1 : b.value - a.value));

  const groups = new Map<string, DbRow[]>();
  for (const r of open) if (r.pairKey) groups.set(r.pairKey, [...(groups.get(r.pairKey) ?? []), r]);
  const pairs: OverviewPair[] = [...groups.entries()].map(([pairKey, legsRows]) => {
    const legs: OverviewLeg[] = legsRows.map((r) => {
      const last = bySymbol.get(r.symbol)?.lastPrice ?? null;
      const sign = r.side === "LONG" ? 1 : -1;
      return { symbol: r.symbol, side: r.side, qty: r.qty, entryPrice: r.entryPrice, lastPrice: last, unrealized: last == null ? 0 : sign * r.qty * (last - r.entryPrice) };
    });
    legs.sort((a, b) => (a.side === b.side ? 0 : a.side === "LONG" ? -1 : 1));
    const entryDate = legsRows.map((r) => sessionDateOf(r.entryTime)).sort()[0];
    const from = sessionDates.indexOf(entryDate);
    const held = sessionDates.filter((d) => d >= entryDate && d <= todayIso).length;
    const expiryDate = from >= 0 ? (sessionDates[from + MAX_HOLD_SESSIONS - 1] ?? null) : null;
    const gross = legs.reduce((s, l) => s + Math.abs(l.qty * (l.lastPrice ?? l.entryPrice)), 0);
    return { pairKey, label: legs.map((l) => l.symbol).join(" / "), legs, entryDate, sessionsHeld: held, maxSessions: MAX_HOLD_SESSIONS, expiryDate, unrealized: legs.reduce((s, l) => s + l.unrealized, 0), gross };
  });
  pairs.sort((a, b) => a.entryDate.localeCompare(b.entryDate));

  const tracked = new Set(open.map((r) => r.symbol));
  const unmatched = brokerPositions.filter((p) => !ETF_SET.has(p.symbol) && !tracked.has(p.symbol));

  // Operazioni chiuse: una coppia = una riga (somma delle gambe), un ETF ribilanciato = una riga per simbolo.
  const closedRows = rows.filter((r) => r.status === "closed" && r.exitTime);
  const closedGroups = new Map<string, DbRow[]>();
  for (const r of closedRows) {
    const k = r.pairKey ? `p:${r.pairKey}` : `s:${r.id}`;
    closedGroups.set(k, [...(closedGroups.get(k) ?? []), r]);
  }
  const closed: OverviewTrade[] = [...closedGroups.values()].map((g) => {
    const last = g.map((r) => r.exitTime!).sort().at(-1)!;
    const isPair = g[0].pairKey != null;
    const strategy = isPair ? "pairs" : g[0].strategyId === REAL_CORE_STRATEGY_ID ? "etf" : "altro";
    return {
      date: sessionDateOf(last),
      strategy,
      label: g.map((r) => `${r.side === "LONG" ? "+" : "−"}${r.symbol}`).join(" / "),
      reason: reasonLabel(g.find((r) => r.exitReason)?.exitReason ?? null),
      realized: g.reduce((s, r) => s + (r.realizedPnl ?? 0), 0),
    };
  });
  closed.sort((a, b) => b.date.localeCompare(a.date));

  const etfValue = etf.reduce((s, e) => s + Math.abs(e.value), 0);
  const pairsGross = pairs.reduce((s, p) => s + p.gross, 0);
  const otherGross = unmatched.reduce((s, p) => s + Math.abs(p.marketValue), 0);
  const pct = (v: number) => (equity > 0 ? (v / equity) * 100 : 0);
  return { etf, pairs, unmatched, closed, etfPct: pct(etfValue), pairsGrossPct: pct(pairsGross), grossPct: pct(etfValue + pairsGross + otherGross) };
}

interface AlpacaAccount { equity: string; last_equity: string }
interface AlpacaPos { symbol: string; qty: string; avg_entry_price: string; current_price: string; market_value: string; unrealized_pl: string }
interface AlpacaHistory { timestamp: number[]; equity: (number | null)[] }
interface AlpacaClock { is_open: boolean }

/** Data di seduta di un punto della portfolio history giornaliera: Alpaca lo marca alla mezzanotte (ora di New York) che CHIUDE la seduta. */
function historySessionDate(ts: number): string {
  return new Date((ts - 1) * 1000).toLocaleDateString("en-CA", { timeZone: "America/New_York" });
}

const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

export async function loadRealOverview(): Promise<RealOverview> {
  const todayIso = new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" });
  const [account, positions, history, clock, rowsRaw, control, coreRows] = await Promise.all([
    alpacaFetch<AlpacaAccount>("/v2/account"),
    alpacaFetch<AlpacaPos[]>("/v2/positions"),
    alpacaFetch<AlpacaHistory>("/v2/account/portfolio/history?period=6M&timeframe=1D").catch(() => ({ timestamp: [], equity: [] })),
    alpacaFetch<AlpacaClock>("/v2/clock").catch(() => null),
    db().query(
      `SELECT id, strategy_id, symbol, side, qty::float8 AS qty, entry_price::float8 AS entry_price, entry_time,
              exit_price::float8 AS exit_price, exit_time, realized_pnl::float8 AS realized_pnl, exit_reason, pair_key, status
       FROM real_positions WHERE status = 'open' OR exit_time >= $1::date
       ORDER BY entry_time`,
      [RESET_DATE]
    ) as unknown as Promise<Record<string, unknown>[]>,
    readTradingControl(),
    db()`SELECT value FROM lab_state WHERE strategy_id = 'real_core' AND key = 'rebalance' ORDER BY trading_date DESC LIMIT 1` as unknown as Promise<{ value: { date?: string; month?: string } }[]>,
  ]);

  const rows: DbRow[] = rowsRaw.map((r) => ({
    id: Number(r.id),
    strategyId: String(r.strategy_id),
    symbol: String(r.symbol),
    side: r.side === "SHORT" ? "SHORT" : "LONG",
    qty: Number(r.qty),
    entryPrice: Number(r.entry_price),
    entryTime: new Date(r.entry_time as string).toISOString(),
    exitPrice: r.exit_price == null ? null : Number(r.exit_price),
    exitTime: r.exit_time == null ? null : new Date(r.exit_time as string).toISOString(),
    realizedPnl: r.realized_pnl == null ? null : Number(r.realized_pnl),
    exitReason: (r.exit_reason as string | null) ?? null,
    pairKey: (r.pair_key as string | null) ?? null,
    status: r.status === "closed" ? "closed" : "open",
  }));

  const firstEntry = rows.filter((r) => r.status === "open").map((r) => sessionDateOf(r.entryTime)).sort()[0] ?? todayIso;
  const sessionDates = await alpacaFetch<{ date: string }[]>(`/v2/calendar?start=${firstEntry < RESET_DATE ? firstEntry : RESET_DATE}&end=${addDays(todayIso, 120)}`)
    .then((c) => c.map((x) => x.date).sort())
    .catch(() => [] as string[]);

  const equity = Number(account.equity);
  const lastEquity = Number(account.last_equity);
  const brokerPositions: BrokerPosition[] = positions.map((p) => ({
    symbol: p.symbol,
    qty: Number(p.qty),
    avgPrice: Number(p.avg_entry_price),
    lastPrice: Number(p.current_price),
    marketValue: Number(p.market_value),
    unrealized: Number(p.unrealized_pl),
  }));

  const hist = history.timestamp
    .map((t, i) => ({ date: historySessionDate(t), equity: history.equity[i] }))
    .filter((h): h is { date: string; equity: number } => h.equity != null && h.equity > 0 && h.date >= RESET_DATE);
  // La giornata in corso viene dall'account (più fresca della history); senza duplicare la data.
  const histNoToday = hist.filter((h) => h.date < todayIso);
  const historyOut = [...histNoToday, { date: todayIso, equity }];
  const baselineEquity = hist.find((h) => h.date === RESET_DATE)?.equity ?? null;

  const grouped = buildOverview({ equity, brokerPositions, rows, sessionDates, todayIso });

  const coreState = coreRows[0]?.value ?? null;
  const lastRebalanceDate = coreState?.date ?? null;
  let nextRebalanceDate: string | null = null;
  if (coreState?.month) {
    const [y, m] = coreState.month.split("-").map(Number);
    const firstNext = `${m === 12 ? y + 1 : y}-${String(m === 12 ? 1 : m + 1).padStart(2, "0")}-01`;
    nextRebalanceDate = sessionDates.find((d) => d >= firstNext) ?? firstNext;
  }

  return {
    asOf: new Date().toISOString(),
    marketOpen: clock ? clock.is_open : null,
    equity,
    lastEquity,
    dayChange: equity - lastEquity,
    baseline: { date: RESET_DATE, equity: baselineEquity },
    sinceReset: baselineEquity == null ? null : equity - baselineEquity,
    history: historyOut,
    maxGrossPct: MAX_TOTAL_GROSS * 100,
    ...grouped,
    control,
    core: { lastRebalanceDate, nextRebalanceDate },
  };
}
