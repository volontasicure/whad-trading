// Interruttore manuale degli ingressi sul conto reale (tabella real_trading_control, dal 7/12/2026).
//
// Prima il gate era la conferma giornaliera del debriefing: senza un clic ogni mattina
// runRealExecution saltava per intero, USCITE COMPRESE. Dal 10/11 al 7/12/2026 nessuna conferma
// → nessuna nuova coppia e nessuna uscita a z-score sul reale per quattro settimane. Ora il
// sistema opera da solo e questo interruttore serve solo a fermarlo: se acceso blocca i nuovi
// ingressi e il ribilanciamento ETF; le uscite, lo stop a tempo e la chiusura EOD girano sempre.
//
// Se la lettura fallisce si considera SOSPESO (nel dubbio non si apre nulla; le uscite non
// dipendono da qui).

import { db } from "./db.js";

export interface TradingControl {
  entriesSuspended: boolean;
  updatedAt: string | null;
}

export async function readTradingControl(): Promise<TradingControl> {
  try {
    const rows = (await db()`
      SELECT entries_suspended, updated_at FROM real_trading_control WHERE id = 1
    `) as unknown as { entries_suspended: boolean; updated_at: string }[];
    if (rows.length === 0) return { entriesSuspended: false, updatedAt: null };
    return { entriesSuspended: rows[0].entries_suspended, updatedAt: rows[0].updated_at };
  } catch {
    return { entriesSuspended: true, updatedAt: null };
  }
}

export async function setEntriesSuspended(suspended: boolean): Promise<TradingControl> {
  const rows = (await db()`
    INSERT INTO real_trading_control (id, entries_suspended, updated_at) VALUES (1, ${suspended}, now())
    ON CONFLICT (id) DO UPDATE SET entries_suspended = EXCLUDED.entries_suspended, updated_at = now()
    RETURNING entries_suspended, updated_at
  `) as unknown as { entries_suspended: boolean; updated_at: string }[];
  return { entriesSuspended: rows[0].entries_suspended, updatedAt: rows[0].updated_at };
}
