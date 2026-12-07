// Chiusura reale di fine seduta (EOD) e finalizzazione della riga sessions — logica condivisa
// tra api/cron/tick.ts (percorso primario dal 29/9/2026) e api/cron/eod-close.ts (backup
// ridondante). Entrambi chiamano le stesse funzioni qui sotto: nessuna logica duplicata.
//
// Storia: fino al 24/9/2026 questa logica viveva solo in api/cron/eod-close.ts, su un cron
// GitHub Actions separato (eod-close.yml, tre schedule ravvicinati per coprire l'incertezza
// sull'ora legale). Dal 24/9 quel workflow ha iniziato ad arrivare sempre più in ritardo —
// verificato con `gh run view --log`, non solo dal timestamp della lista: invocazioni fino a
// 3-5 ore dopo la chiusura reale, e a quell'ora il codice trova il mercato già chiuso e
// no-op'pa ("skipped: mercato chiuso") invece di chiudere le posizioni. Causa probabile:
// GitHub deprioritizza sotto carico i workflow con molti trigger ravvicinati (3 cron × ogni 5
// min ≈ 20 trigger in 100 minuti) — tick.yml (un solo cron ogni 5 minuti tutto il giorno) non
// ha mai avuto questo problema, sempre puntuale. Conseguenza reale: nessuna chiusura EOD reale
// dal 28/9, SBUX (ORB) rimasta aperta due notti di fila — protetta comunque dal bracket order
// sul broker, non scoperta come NKE il 18-22/9, ma la regola "chiudi sempre a fine giornata"
// del 22/9/2026 di fatto non scattava più.
//
// Fix, 29/9/2026: percorso primario spostato dentro tick.ts (stesso scheduler affidabile della
// rete di sicurezza EOD dei lab, server/labEod.ts). api/cron/eod-close.ts resta attivo come
// backup, per la stessa ragione di ridondanza già applicata a tick.ts/eod-close.yml in
// passato ("nessuno scheduler singolo è affidabile") — stavolta il backup era quello rotto,
// non il principale, lezione da tenere a mente se dovesse succedere di nuovo.

import { alpacaFetch } from "./alpaca.js";
import { db } from "./db.js";
import { fetchMarketSession } from "./marketHours.js";
import { CAPITAL } from "./pairsTrading.js";
import { todayResultFor, STRATEGY_IDS } from "./debrief.js";
import { computeEligibility } from "./strategyAllocation.js";
import { findOrphanLegIds } from "./realSymbols.js";
import { findExpiredPairs, sessionDateOf, type PairHoldInfo } from "./pairsTimeStop.js";
import { REAL_CORE_STRATEGY_ID } from "./realCore.js";
import { ALL_SYMBOLS as ETF_SYMBOLS } from "./trendEtf.js";

const ETF_SYMBOL_SET = new Set(ETF_SYMBOLS);

export interface AlpacaEodPosition {
  symbol: string;
  unrealized_pl: string;
  current_price: string;
}

export interface RealEodOpenRow {
  id: number;
  symbol: string;
  pair_key: string | null;
  side: "LONG" | "SHORT";
  qty: number;
  entry_price: number;
  /** Orario di apertura, per lo stop a tempo del pairs (server/pairsTimeStop.ts). */
  entry_time?: string | Date;
  /** Le righe del portafoglio ETF reale ("core", server/realCore.ts) non si chiudono mai a fine giornata. */
  strategy_id?: string;
}

/**
 * Un'operazione di chiusura EOD su un simbolo. Il conto Alpaca ha UNA posizione netta per
 * titolo, condivisa da tutte le strategie: se sullo stesso simbolo ci sono anche gambe di una
 * coppia, NON si può chiudere l'intera posizione (era il bug dell'8/10/2026: 22 azioni AVGO
 * vendute, 6 delle quali erano la gamba del pairs) — si invia un ordine parziale per la sola
 * quantità delle righe singole e si marcano chiuse solo quelle.
 */
export interface RealEodClosePlan {
  position: AlpacaEodPosition;
  /** Righe real_positions da marcare chiuse con questa operazione (vuoto = posizione senza righe). */
  rows: RealEodOpenRow[];
  /** true = DELETE dell'intera posizione broker; false = ordine a mercato parziale. */
  whole: boolean;
  /** Solo se whole = false: lato e quantità (azioni) dell'ordine parziale; qty 0 = nessun ordine. */
  orderSide?: "buy" | "sell";
  orderQty?: number;
  /** Coppie (pair_key) chiuse da questa operazione per lo stop a tempo: motivo d'uscita "max_hold_days" invece di "orphan_leg". */
  timeStopPairs?: string[];
}

interface AlpacaOrder {
  id: string;
  filled_avg_price: string | null;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Le gambe stop/target dei bracket order (ORB reale) tengono "prenotate" le azioni: finché
 * sono aperte, Alpaca rifiuta la chiusura manuale della posizione. Il 18/9/2026 questo ha
 * fatto fallire ogni tentativo EOD (closed 0, failed 4) e 4 posizioni profittevoli hanno
 * passato il weekend. Va quindi annullato ogni ordine aperto sul simbolo prima di chiudere,
 * aspettando che l'annullamento (asincrono lato broker) sia effettivo.
 */
async function cancelOpenOrders(symbol: string): Promise<void> {
  const openOrders = await alpacaFetch<AlpacaOrder[]>(`/v2/orders?status=open&symbols=${encodeURIComponent(symbol)}&nested=false&limit=50`);
  await Promise.allSettled(openOrders.map((o) => alpacaFetch(`/v2/orders/${o.id}`, { method: "DELETE" })));
  for (let i = 0; i < 6; i++) {
    const still = await alpacaFetch<AlpacaOrder[]>(`/v2/orders?status=open&symbols=${encodeURIComponent(symbol)}&nested=false&limit=50`);
    if (still.length === 0) return;
    await sleep(500);
  }
}

/**
 * Esegue un'operazione di chiusura EOD sul broker e registra l'uscita SOLO nelle righe del
 * piano (mai in tutte le righe aperte del simbolo: potrebbero includere gambe di coppie).
 */
async function closeAndRecord(plan: RealEodClosePlan): Promise<void> {
  const p = plan.position;
  await cancelOpenOrders(p.symbol);

  let orderId: string | null = null;
  let price: number;
  if (plan.whole || (plan.orderQty ?? 0) > 0) {
    const order = plan.whole
      ? await alpacaFetch<AlpacaOrder>(`/v2/positions/${encodeURIComponent(p.symbol)}`, { method: "DELETE" })
      : await alpacaFetch<AlpacaOrder>("/v2/orders", {
          method: "POST",
          body: JSON.stringify({ symbol: p.symbol, side: plan.orderSide, qty: plan.orderQty, type: "market", time_in_force: "day" }),
        });
    orderId = order.id;
    let exitPrice = order.filled_avg_price ? Number(order.filled_avg_price) : null;
    for (let i = 0; i < 3 && exitPrice == null; i++) {
      await sleep(500);
      const check = await alpacaFetch<AlpacaOrder>(`/v2/orders/${order.id}`);
      if (check.filled_avg_price) exitPrice = Number(check.filled_avg_price);
    }
    price = exitPrice ?? Number(p.current_price);
  } else {
    // Le righe singole si compensano tra loro (net 0) e restano solo gambe di coppia: nessun
    // ordine da inviare, si registra la chiusura contabile al prezzo corrente.
    price = Number(p.current_price);
  }

  for (const r of plan.rows) {
    const dir = r.side === "LONG" ? 1 : -1;
    const realizedPnl = Math.round(r.qty * (price - r.entry_price) * dir);
    await db()`
      UPDATE real_positions
      SET status = 'closed', exit_price = ${price}, exit_time = now(), realized_pnl = ${realizedPnl},
          exit_reason = ${r.pair_key ? (plan.timeStopPairs?.includes(r.pair_key) ? "max_hold_days" : "orphan_leg") : "eod"}, broker_exit_order_id = ${orderId}
      WHERE id = ${r.id}
    `;
  }
}

/**
 * Determina quali posizioni Alpaca chiudere a fine giornata: le singole (ORB/VWAP — nessun
 * pair_key in real_positions) sempre, in utile o in perdita, dal 22/9/2026 — stessa regola e
 * stessa evidenza da backtest di decideLabEodCloses (server/labEod.ts, dettagli lì). Le gambe
 * di una coppia (pair_key valorizzato) non si chiudono MAI per regola EOD, dall'1/10/2026 —
 * escono solo per z-score (decidePairsExits, server/pairsTrading.ts: rientro o stop), mai per
 * il solo fatto che sia finita la giornata. Prima (dal 22/9) chiudevano insieme se il P&L
 * combinato era positivo: backtest su due finestre indipendenti di quasi 200 sedute ha mostrato
 * che quella regola di fatto sostituiva l'uscita vera della strategia con un incasso anticipato
 * (168 chiusure su 189 erano l'EOD opportunistico, solo 2 il vero rientro dello z-score) e
 * tagliava la reversione prima che si completasse — rimuovendola il pairs migliora su
 * entrambe le finestre (+1.898→+2.376 recente, +2.401→+2.725 fuori campione), a differenza di
 * ORB/VWAP dove la stessa idea ("mai chiudere nulla") migliora una finestra e peggiora
 * nettamente l'altra — vedi CLAUDE.md "Backtest approfondito, 1/10/2026". Una posizione Alpaca
 * senza riga corrispondente in real_positions (non dovrebbe succedere) resta sulla vecchia
 * regola prudente "chiudi solo se in utile".
 *
 * Dal 10/10/2026 il piano è per QUANTITÀ, non per simbolo (vedi RealEodClosePlan): se sul
 * simbolo ci sono anche gambe di una coppia, si chiude solo la parte delle righe singole. Una
 * gamba di coppia rimasta SOLA (l'altra chiusa o mai aperta) è un'esposizione non coperta che
 * la strategia non accetta: a fine giornata si chiude anch'essa (exit_reason "orphan_leg"),
 * come rete di sicurezza di realExecution.ts che la chiude già a ogni tick.
 */
export function decideRealEodCloses(
  positions: AlpacaEodPosition[],
  openRows: RealEodOpenRow[],
  /** Coppie scadute per lo stop a tempo (server/pairsTimeStop.ts): entrambe le gambe si chiudono a fine seduta. */
  expiredPairs: Set<string> = new Set()
): RealEodClosePlan[] {
  const orphanIds = findOrphanLegIds(openRows);
  const rowsBySymbol = new Map<string, RealEodOpenRow[]>();
  for (const r of openRows) {
    // Portafoglio ETF reale: posizioni tenute settimane, escluse dalla regola EOD (come i lab D/E).
    if (r.strategy_id === REAL_CORE_STRATEGY_ID) continue;
    if (!rowsBySymbol.has(r.symbol)) rowsBySymbol.set(r.symbol, []);
    rowsBySymbol.get(r.symbol)!.push(r);
  }

  const plans: RealEodClosePlan[] = [];
  for (const p of positions) {
    const rows = rowsBySymbol.get(p.symbol) ?? [];
    if (rows.length === 0) {
      // Un ETF del portafoglio reale non si chiude mai qui, nemmeno senza righe (es. DB non scritto dopo un ordine):
      // lo segnala la riconciliazione broker↔DB del controllo di coerenza.
      if (ETF_SYMBOL_SET.has(p.symbol)) continue;
      if (Number(p.unrealized_pl) > 0) plans.push({ position: p, rows: [], whole: true });
      continue;
    }
    // Da chiudere: singole (nessun pair_key) e gambe orfane. Le gambe di coppie complete restano.
    const closing = rows.filter((r) => !r.pair_key || orphanIds.has(r.id) || expiredPairs.has(r.pair_key));
    if (closing.length === 0) continue;
    const timeStopPairs = [...new Set(closing.filter((r) => r.pair_key && expiredPairs.has(r.pair_key) && !orphanIds.has(r.id)).map((r) => r.pair_key!))];
    const staying = rows.length - closing.length;
    if (staying === 0) {
      plans.push({ position: p, rows: closing, whole: true, timeStopPairs });
      continue;
    }
    const net = closing.reduce((s, r) => s + (r.side === "LONG" ? r.qty : -r.qty), 0);
    plans.push({ position: p, rows: closing, whole: false, orderSide: net > 0 ? "sell" : "buy", orderQty: Math.abs(net), timeStopPairs });
  }
  return plans;
}

export interface RealEodCloseSummary {
  evaluated: number;
  closed: number;
  failed: number;
  errors: string[];
  symbols: string[];
  /** Vero se questa chiamata si è fermata subito perché un'altra era appena passata (vedi EOD_CLOSE_LOCK_SECONDS sotto) — nessuna posizione valutata, non un errore. */
  skippedByLock?: boolean;
}

/**
 * Finestra minima tra due esecuzioni effettive di runRealEodClose. Trovato l'1/10/2026: il
 * 30/9 due chiamate a 2,6 secondi di distanza (probabilmente due tick consecutivi entro la
 * finestra nearClose di 20 minuti, in corsa sulla vista non ancora aggiornata delle posizioni
 * Alpaca) hanno chiuso due volte la stessa posizione BA — 40 azioni vendute nella prima
 * chiusura, altre 32 nella seconda prima che la prima si riflettesse su Alpaca, lasciando un
 * corto da 32 azioni mai registrato in real_positions. 60 secondi è ben sotto la cadenza
 * normale di 5 minuti tra un tick e l'altro (non blocca i tentativi legittimi nella stessa
 * finestra di chiusura), ma esclude con margine qualunque corsa ravvicinata come quella vista.
 */
const EOD_CLOSE_LOCK_SECONDS = 60;

/**
 * Lock a riga singola (eod_close_lock, db/schema.sql): UPDATE atomica con condizione sul tempo
 * trascorso, niente TOCTOU tra controllo e scrittura — la seconda chiamata ravvicinata non
 * trova righe da aggiornare (0 rows), non "vede" un valore stale e poi scrive comunque.
 */
async function tryAcquireEodCloseLock(): Promise<boolean> {
  const rows = (await db()`
    UPDATE eod_close_lock SET last_run_at = now()
    WHERE id = true AND (last_run_at IS NULL OR last_run_at < now() - make_interval(secs => ${EOD_CLOSE_LOCK_SECONDS}))
    RETURNING last_run_at
  `) as unknown as { last_run_at: string }[];
  return rows.length > 0;
}

/**
 * Orchestratore: legge posizioni Alpaca + righe real_positions aperte, decide e chiude. Il
 * chiamante decide quando invocarla (vicino alla chiusura) — questa funzione non controlla da
 * sola l'orologio di mercato, per restare chiamabile sia da tick.ts (che lo controlla già per
 * conto suo, nearClose) sia da eod-close.ts (che ha il proprio controllo separato). Si ferma
 * subito, senza valutare nulla, se un'altra chiamata è passata negli ultimi
 * EOD_CLOSE_LOCK_SECONDS (vedi sopra) — protegge dall'esecuzione doppia ravvicinata.
 */
export async function runRealEodClose(): Promise<RealEodCloseSummary> {
  const acquired = await tryAcquireEodCloseLock();
  if (!acquired) {
    return { evaluated: 0, closed: 0, failed: 0, errors: [], symbols: [], skippedByLock: true };
  }

  const positions = await alpacaFetch<AlpacaEodPosition[]>("/v2/positions");
  const openRows = (await db()`
    SELECT id, strategy_id, symbol, pair_key, side, qty::float8 AS qty, entry_price::float8 AS entry_price, entry_time
    FROM real_positions WHERE status = 'open'
  `) as unknown as RealEodOpenRow[];

  // Stop a tempo del pairs: coppie COMPLETE (due gambe) aperte da almeno MAX_HOLD_SESSIONS sedute. Un errore del
  // calendario non deve impedire le altre chiusure EOD: in quel caso nessuna coppia scade oggi, riprova al prossimo tick.
  let expiredPairs = new Set<string>();
  try {
    const byKey = new Map<string, RealEodOpenRow[]>();
    for (const r of openRows) if (r.pair_key && r.entry_time) byKey.set(r.pair_key, [...(byKey.get(r.pair_key) ?? []), r]);
    const infos: PairHoldInfo[] = [...byKey.entries()]
      .filter(([, legs]) => legs.length >= 2)
      .map(([pairKey, legs]) => ({ pairKey, entryDate: legs.map((l) => sessionDateOf(l.entry_time!)).sort()[0] }));
    expiredPairs = await findExpiredPairs(infos, new Date().toISOString().slice(0, 10));
  } catch {
    expiredPairs = new Set();
  }
  const toClose = decideRealEodCloses(positions, openRows, expiredPairs);

  const results = await Promise.allSettled(toClose.map((plan) => closeAndRecord(plan)));
  const closed = results.filter((r) => r.status === "fulfilled").length;
  const failed = results.length - closed;
  const errors = results.flatMap((r, i) =>
    r.status === "rejected" ? [`${toClose[i].position.symbol}: ${(r.reason as Error).message}`] : []
  );

  return { evaluated: positions.length, closed, failed, errors, symbols: toClose.map((plan) => plan.position.symbol) };
}

/**
 * Scrive la riga sessions di oggi (storico reale del debriefing) — idempotente (ON CONFLICT
 * DO UPDATE), sicura da richiamare più volte nella stessa finestra di chiusura. Dal
 * 25/9/2026 (server/strategyAllocation.ts, niente più un'unica proposta esclusiva): strategy_id
 * è l'elenco delle strategie ammesse oggi unite da "+" (es. "pairs+vwap_reversion"), net/trades
 * sono la somma su quelle stesse, calcolati sul lab (todayResultFor, sedute *precedenti* a oggi
 * per l'ammissione — il risultato è identico a qualunque ora venga chiesto). Se nessuna
 * strategia è ammessa, non scrive nulla.
 */
export async function finalizeTodaySession(): Promise<{ skipped: true; reason: string } | { skipped: false; strategyId: string; net: number }> {
  const tradingDate = new Date().toISOString().slice(0, 10);
  const eligibility = await computeEligibility(tradingDate);
  const allocatedIds = eligibility.filter((e) => e.eligible).map((e) => e.strategyId);
  if (allocatedIds.length === 0) return { skipped: true, reason: "nessuna strategia ammessa oggi (vedi computeEligibility)" };

  const session = await fetchMarketSession(tradingDate);
  if (!session) return { skipped: true, reason: "nessuna sessione di mercato per oggi nel calendario" };

  const todayByStrategy = new Map<string, { net: number; trades: number }>();
  for (const id of STRATEGY_IDS) {
    todayByStrategy.set(id, await todayResultFor(id, session.openUtc));
  }
  const strategyIdLabel = allocatedIds.join("+");
  const allocatedToday = allocatedIds.reduce((s, id) => s + (todayByStrategy.get(id)?.net ?? 0), 0);
  const allocatedTrades = allocatedIds.reduce((s, id) => s + (todayByStrategy.get(id)?.trades ?? 0), 0);
  const excludedIds = STRATEGY_IDS.filter((id) => !allocatedIds.includes(id));
  const avgAllocated = allocatedToday / allocatedIds.length;
  const avgExcluded = excludedIds.length > 0 ? excludedIds.reduce((s, id) => s + (todayByStrategy.get(id)?.net ?? 0), 0) / excludedIds.length : avgAllocated;
  // % di quanto la media delle strategie ammesse si è discostata dalla media delle escluse, sul
  // capitale di un lab — non "lab vs conto reale" (vedi CLAUDE.md Prossimi passi #2).
  const deviationPct = ((avgAllocated - avgExcluded) / CAPITAL) * 100;

  const confirmRows = (await db()`
    SELECT confirmed_at FROM debrief_confirmations WHERE trading_date = ${tradingDate}
  `) as unknown as { confirmed_at: string }[];

  await db()`
    INSERT INTO sessions (trading_date, strategy_id, net, deviation_pct, trades, costs, confirmed_at)
    VALUES (${tradingDate}, ${strategyIdLabel}, ${allocatedToday}, ${deviationPct}, ${allocatedTrades}, 0, ${confirmRows[0]?.confirmed_at ?? null})
    ON CONFLICT (trading_date) DO UPDATE SET
      strategy_id = EXCLUDED.strategy_id, net = EXCLUDED.net, deviation_pct = EXCLUDED.deviation_pct,
      trades = EXCLUDED.trades, costs = EXCLUDED.costs, confirmed_at = EXCLUDED.confirmed_at
  `;

  return { skipped: false, strategyId: strategyIdLabel, net: allocatedToday };
}
