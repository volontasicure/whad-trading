// Portafoglio ETF ("CORE") sul conto reale, dal 7/12/2026. È lo stesso portafoglio dei lab D e E (server/trendEtf.ts):
// 50% trend (ETF sopra la media, pesi inversi alla volatilità, target di vol) + 50% rotazione (i migliori ETF per
// momentum, solo se battono i T-bill), quota non investita in BIL, ribilanciamento alla prima seduta di ogni mese.
// Il pairs resta sovrapposto sullo stesso capitale (si autofinanzia con le vendite allo scoperto).
//
// Perché: nel backtest di produzione su 10 anni (CLAUDE.md, "Ridisegno integrale") il conto con il solo pairs rende
// quanto i T-bill con il 95% del capitale fermo; il CORE + pairs 1× ha dato fuori campione 2019-2026 13,8%/anno,
// drawdown 11,4%, in gran parte premio al rischio gestito, non alpha. Approvato da Nicola il 7/12/2026.
//
// Scelte di esecuzione:
//   - una sola strategy_id "core" sul reale (non due righe trend/rotazione sullo stesso ETF: sul broker c'è una sola
//     posizione netta per simbolo); i pesi sono 0,5 × trend + 0,5 × rotazione, identici alla vista combinata del lab;
//   - la quantità ATTUALE si legge dal broker, non dal DB: un giro ripetuto (tick doppio, ordine partito e DB non
//     scritto) ricalcola sul vero e non raddoppia gli ordini;
//   - si invia al broker solo la DIFFERENZA; nel DB la riga del simbolo si chiude al prezzo del fill e se ne apre una
//     nuova alla quantità target (stesso modello "una riga = un giro completo" di real_positions: il P&L totale torna,
//     il realizzato della parte non scambiata è a prezzo di mercato del momento);
//   - banda del 20% come nel lab: un ETF già in portafoglio entro ±20% del target non si tocca;
//   - tetto all'esposizione lorda del conto (MAX_TOTAL_GROSS, ETF + gambe del pairs): oltre, si riduce prima BIL;
//   - al massimo MAX_ORDERS_PER_TICK ordini per tick, vendite prima degli acquisti: il ribilanciamento si completa
//     in più tick (le quantità sul broker dicono da dove ripartire) senza allungare troppo la funzione;
//   - l'interruttore manuale (server/realControl.ts) sospende il ribilanciamento; la chiusura EOD non tocca mai
//     queste righe (server/realEod.ts).

import { alpacaFetch, requireCredentials } from "./alpaca.js";
import { db } from "./db.js";
import { readTradingControl } from "./realControl.js";
import {
  ALL_SYMBOLS,
  CASH_SYMBOL,
  CORE_PARAMS,
  MIN_HISTORY,
  REBALANCE_BAND,
  TREND_SYMBOLS,
  computeRotationWeights,
  computeTargetWeights,
  isRebalanceDue,
  monthOf,
  type TargetPlan,
} from "./trendEtf.js";

export const REAL_CORE_STRATEGY_ID = "core";
/** Interruttore di codice: false = il CORE reale non ribilancia (le posizioni esistenti restano, nessuna chiusura EOD). */
export const REAL_CORE_ENABLED = true;
/** Esposizione lorda massima del conto (|long| + |short|) in multipli dell'equity. Reg T overnight = 2,0: margine di sicurezza. */
export const MAX_TOTAL_GROSS = 1.8;
export const MAX_ORDERS_PER_TICK = 5;
/** Dopo questo numero di tick con errori nello stesso mese il ribilanciamento si dà per chiuso (riprova il mese dopo). */
export const MAX_ERROR_TICKS = 3;
const STATE_ID = "real_core";
const STATE_KEY = "rebalance";
const LOCK_NAME = "real_core";
const LOCK_SECONDS = 120;
const SKIP_IF_TICK_SLOWER_THAN_MS = 6_000;

/** Pesi del CORE reale: metà trend, metà rotazione, BIL compreso. Pura. */
export function combineCoreWeights(trend: TargetPlan, rotation: TargetPlan): Record<string, number> {
  const out: Record<string, number> = {};
  for (const s of ALL_SYMBOLS) out[s] = 0.5 * (trend.weights[s] ?? 0) + 0.5 * (rotation.weights[s] ?? 0);
  return out;
}

/**
 * Riduce i pesi del CORE perché ETF + resto del conto (gambe del pairs, `otherGross` in $) non superino
 * `maxTotalGross` × equity: prima si toglie BIL, poi, se non basta, si scalano gli ETF di rischio. Pura.
 */
export function applyGrossCap(weights: Record<string, number>, equity: number, otherGross: number, maxTotalGross: number = MAX_TOTAL_GROSS): Record<string, number> {
  const out = { ...weights };
  const total = Object.values(out).reduce((a, b) => a + b, 0);
  const room = Math.max(0, maxTotalGross - otherGross / Math.max(equity, 1));
  if (total <= room) return out;
  let excess = total - room;
  const cut = Math.min(out[CASH_SYMBOL] ?? 0, excess);
  out[CASH_SYMBOL] = (out[CASH_SYMBOL] ?? 0) - cut;
  excess -= cut;
  if (excess > 1e-12) {
    const risky = TREND_SYMBOLS.reduce((s, x) => s + (out[x] ?? 0), 0);
    const k = risky > 0 ? Math.max(0, (risky - excess) / risky) : 0;
    for (const x of TREND_SYMBOLS) out[x] = (out[x] ?? 0) * k;
  }
  return out;
}

export interface CoreOrder {
  symbol: string;
  current: number;
  target: number;
  /** target − current: positivo = acquisto. */
  delta: number;
  price: number;
}

/** Ordini per portare le quantità del broker ai pesi target, con la banda; vendite prima degli acquisti. Pura. */
export function planCoreOrders(
  weights: Record<string, number>,
  equity: number,
  prices: Record<string, number>,
  held: Record<string, number>,
  band: number = REBALANCE_BAND
): CoreOrder[] {
  const orders: CoreOrder[] = [];
  for (const symbol of ALL_SYMBOLS) {
    const price = prices[symbol];
    if (price == null || !(price > 0)) continue;
    const current = held[symbol] ?? 0;
    const target = Math.max(0, Math.floor(((weights[symbol] ?? 0) * equity) / price));
    if (current === target) continue;
    if (current > 0 && target > 0 && Math.abs(target - current) / current <= band) continue;
    orders.push({ symbol, current, target, delta: target - current, price });
  }
  return orders.sort((a, b) => a.delta - b.delta); // vendite (delta < 0) prima
}

export interface RealCoreState {
  month: string;
  version: string;
  date: string;
  at: string;
  complete: boolean;
  errorTicks: number;
  equity: number;
  otherGross: number;
  weights: Record<string, number>;
  orders: { symbol: string; current: number; target: number; fill: number | null; error?: string }[];
}

/** Dovuto: mese nuovo, parametri nuovi, oppure ribilanciamento del mese non ancora completato. Pura. */
export function isRealCoreDue(state: RealCoreState | null, todayIso: string): boolean {
  if (!state) return true;
  if (isRebalanceDue(state.month, todayIso, state.version ?? null)) return true;
  return !state.complete && state.errorTicks < MAX_ERROR_TICKS;
}

interface AlpacaPositionRow {
  symbol: string;
  qty: string;
  market_value: string;
}
interface AlpacaAccountRow {
  equity: string;
}
interface AlpacaOrderRow {
  id: string;
  filled_avg_price: string | null;
}

async function loadState(): Promise<RealCoreState | null> {
  const rows = (await db()`
    SELECT value FROM lab_state WHERE strategy_id = ${STATE_ID} AND key = ${STATE_KEY} ORDER BY trading_date DESC LIMIT 1
  `) as unknown as { value: RealCoreState }[];
  return rows[0]?.value ?? null;
}

async function saveState(tradingDate: string, state: RealCoreState): Promise<void> {
  await db()`
    INSERT INTO lab_state (strategy_id, trading_date, key, value, updated_at)
    VALUES (${STATE_ID}, ${tradingDate}, ${STATE_KEY}, ${JSON.stringify(state)}::jsonb, now())
    ON CONFLICT (strategy_id, trading_date, key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()
  `;
}

async function tryAcquireLock(): Promise<boolean> {
  const rows = (await db()`
    INSERT INTO job_locks (name, locked_at) VALUES (${LOCK_NAME}, now())
    ON CONFLICT (name) DO UPDATE SET locked_at = now()
    WHERE job_locks.locked_at < now() - make_interval(secs => ${LOCK_SECONDS})
    RETURNING name
  `) as unknown as { name: string }[];
  return rows.length > 0;
}

async function submitOrder(symbol: string, delta: number): Promise<{ orderId: string; fill: number | null }> {
  const order = await alpacaFetch<AlpacaOrderRow>("/v2/orders", {
    method: "POST",
    body: JSON.stringify({ symbol, side: delta > 0 ? "buy" : "sell", qty: Math.abs(delta), type: "market", time_in_force: "day" }),
  });
  let fill = order.filled_avg_price ? Number(order.filled_avg_price) : null;
  for (let i = 0; i < 3 && fill == null; i++) {
    await new Promise((r) => setTimeout(r, 400));
    const check = await alpacaFetch<AlpacaOrderRow>(`/v2/orders/${order.id}`);
    if (check.filled_avg_price) fill = Number(check.filled_avg_price);
  }
  return { orderId: order.id, fill };
}

/** Allinea le righe "core" di real_positions per un simbolo alla nuova quantità, al prezzo del fill. */
async function recordInDb(symbol: string, target: number, price: number, orderId: string, now: Date): Promise<void> {
  const nowIso = now.toISOString();
  await db().transaction((tx) => [
    tx`UPDATE real_positions SET status = 'closed', exit_price = ${price}, exit_time = ${nowIso},
         realized_pnl = round(qty * (${price} - entry_price)), exit_reason = 'rebalance', broker_exit_order_id = ${orderId}
       WHERE strategy_id = ${REAL_CORE_STRATEGY_ID} AND symbol = ${symbol} AND status = 'open'`,
    ...(target > 0
      ? [
          tx`INSERT INTO real_positions (strategy_id, symbol, side, qty, entry_price, entry_time, status, broker_order_id)
             VALUES (${REAL_CORE_STRATEGY_ID}, ${symbol}, 'LONG', ${target}, ${price}, ${nowIso}, 'open', ${orderId})`,
        ]
      : []),
  ]);
}

/**
 * Chiamato da api/cron/tick.ts a mercato aperto, dopo l'esecuzione reale. Nei tick normali costa una lettura da
 * lab_state. Non lancia mai: restituisce una nota breve per la risposta del tick.
 */
export async function runRealCoreIfDue(ctx: { now: Date; tradingDate: string; startedAtMs: number; nearClose: boolean; fetchCloses: (todayIso: string) => Promise<Record<string, number[]>>; fetchPrices: () => Promise<Record<string, number>> }): Promise<string> {
  try {
    if (!REAL_CORE_ENABLED) return "core reale: disattivato";
    const state = await loadState();
    if (!isRealCoreDue(state, ctx.tradingDate)) return "core reale: non dovuto";
    if (ctx.nearClose) return "core reale: dovuto, rinviato (vicino alla chiusura)";
    const elapsed = Date.now() - ctx.startedAtMs;
    if (elapsed > SKIP_IF_TICK_SLOWER_THAN_MS) return `core reale: dovuto, saltato (tick lento ${Math.round(elapsed / 100) / 10}s)`;
    if (requireCredentials().environment !== "paper") return "core reale: bloccato (ambiente Alpaca non paper)";
    if ((await readTradingControl()).entriesSuspended) return "core reale: dovuto, sospeso dall'interruttore manuale";
    if (!(await tryAcquireLock())) return "core reale: un altro giro in corso";

    const [closes, prices, account, positions] = await Promise.all([
      ctx.fetchCloses(ctx.tradingDate),
      ctx.fetchPrices(),
      alpacaFetch<AlpacaAccountRow>("/v2/account"),
      alpacaFetch<AlpacaPositionRow[]>("/v2/positions"),
    ]);
    const usable = TREND_SYMBOLS.filter((s) => (closes[s]?.length ?? 0) >= MIN_HISTORY && prices[s] != null);
    if (usable.length < 8 || prices[CASH_SYMBOL] == null || (closes[CASH_SYMBOL]?.length ?? 0) < MIN_HISTORY)
      return `core reale: dati insufficienti (${usable.length}/12 ETF), riprovo`;

    const etf = new Set(ALL_SYMBOLS);
    const held: Record<string, number> = {};
    let otherGross = 0;
    for (const p of positions) {
      if (etf.has(p.symbol)) {
        const q = Number(p.qty);
        if (q < 0) return `core reale: ${p.symbol} risulta short sul broker, ribilanciamento fermo (controllare a mano)`;
        held[p.symbol] = q;
      } else otherGross += Math.abs(Number(p.market_value));
    }
    const equity = Number(account.equity);
    const weights = applyGrossCap(combineCoreWeights(computeTargetWeights(closes), computeRotationWeights(closes)), equity, otherGross);
    const all = planCoreOrders(weights, equity, prices, held);
    const batch = all.slice(0, MAX_ORDERS_PER_TICK);

    const sameMonth = state && state.month === monthOf(ctx.tradingDate) && state.version === CORE_PARAMS.version;
    const done: RealCoreState["orders"] = sameMonth ? [...state!.orders] : [];
    let errors = 0;
    for (const o of batch) {
      try {
        const { orderId, fill } = await submitOrder(o.symbol, o.delta);
        await recordInDb(o.symbol, o.target, fill ?? o.price, orderId, ctx.now);
        done.push({ symbol: o.symbol, current: o.current, target: o.target, fill });
      } catch (err) {
        errors++;
        done.push({ symbol: o.symbol, current: o.current, target: o.target, fill: null, error: (err as Error).message.slice(0, 200) });
      }
    }
    const remaining = all.length - batch.length;
    const next: RealCoreState = {
      month: monthOf(ctx.tradingDate),
      version: CORE_PARAMS.version,
      date: ctx.tradingDate,
      at: ctx.now.toISOString(),
      complete: remaining === 0 && errors === 0,
      errorTicks: (sameMonth ? state!.errorTicks : 0) + (errors > 0 ? 1 : 0),
      equity,
      otherGross,
      weights,
      orders: done.slice(-40),
    };
    await saveState(ctx.tradingDate, next);
    const riskPct = TREND_SYMBOLS.reduce((s, x) => s + (weights[x] ?? 0), 0) * 100;
    return `core reale: ${batch.length - errors} ordini${errors ? `, ${errors} falliti` : ""}${remaining ? `, ${remaining} al prossimo tick` : next.complete ? ", completato" : ""} (rischio ${riskPct.toFixed(0)}%, BIL ${((weights[CASH_SYMBOL] ?? 0) * 100).toFixed(0)}%)`;
  } catch (err) {
    return `core reale: errore (${(err as Error).message})`;
  }
}
