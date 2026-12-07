import type { StrategyId } from "../types";

export interface RealRankingEntry {
  strategyId: StrategyId;
  net: number;
  trades: number;
}

export interface RealSession {
  tradingDate: string;
  /** Dal 25/9/2026 può essere composito ("pairs+vwap_reversion", più strategie ammesse lo stesso giorno) — mai un solo StrategyId garantito. */
  strategyId: string;
  net: number;
  deviationPct: number;
  trades: number;
  costs: number;
  confirmedAt: string | null;
}

/** Una riga per strategia: se è ammessa al capitale reale oggi, con che peso, e perché (o perché no). Dal 25/9/2026 (server/strategyAllocation.ts) sostituisce l'unica proposedStrategyId. */
export interface AllocationEntry {
  strategyId: StrategyId;
  eligible: boolean;
  reason: string;
  sessionsAvailable: number;
  drawdownPct: number;
  /** Media del netto lab sulle ultime 5 sedute (server/strategyAllocation.ts, RECENT_AVG_LOOKBACK_SESSIONS) — solo diagnostica dall'11/10/2026 (non è più un gate: vedi REAL_CAPITAL_STRATEGIES). */
  recentAvgNet: number;
  /** 0 se non ammessa; altrimenti equal-weight tra le ammesse (sempre <= 1, la somma su tutte fa 1 se almeno una è ammessa). */
  weight: number;
}

export interface RealDebrief {
  ranking: RealRankingEntry[];
  /** Quante sedute reali entrano nel calcolo (<20 finché non se ne sono accumulate 20; 0 = nessuno storico ancora, giorno 1). */
  sessionsUsed: number;
  allocation: AllocationEntry[];
  confirmedAt: string | null;
  /** Interruttore manuale degli ingressi reali (dal 7/12/2026): se vero niente nuove posizioni né ribilanciamento ETF; le uscite girano sempre. */
  entriesSuspended?: boolean;
  controlUpdatedAt?: string | null;
  sessions: RealSession[];
}

/** Legge classifica/proposta/storico reali dal backend; lancia se non disponibili. */
export async function fetchDebrief(): Promise<RealDebrief> {
  const res = await fetch("/api/debrief");
  if (!res.ok) {
    throw new Error(`debrief -> ${res.status}`);
  }
  return (await res.json()) as RealDebrief;
}

/** Accende o spegne l'interruttore manuale degli ingressi reali; lancia se la scrittura fallisce. */
export async function setEntriesSuspended(suspend: boolean): Promise<{ entriesSuspended: boolean; controlUpdatedAt: string | null }> {
  const res = await fetch("/api/debrief", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ suspend }),
  });
  if (!res.ok) {
    throw new Error(`debrief suspend -> ${res.status}`);
  }
  return (await res.json()) as { entriesSuspended: boolean; controlUpdatedAt: string | null };
}

/** Registra la conferma di oggi ("Conferma e attiva"); lancia se la scrittura fallisce. */
export async function confirmDebrief(): Promise<{ confirmedAt: string | null }> {
  const res = await fetch("/api/debrief", { method: "POST" });
  if (!res.ok) {
    throw new Error(`debrief confirm -> ${res.status}`);
  }
  return (await res.json()) as { confirmedAt: string | null };
}
