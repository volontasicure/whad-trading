/** Fotografia del conto reale — specchio di RealOverview in server/realOverview.ts (GET /api/real/overview). */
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
  expiryDate: string | null;
  unrealized: number;
  gross: number;
}

export interface OverviewTrade {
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
  unmatched: { symbol: string; qty: number; marketValue: number; unrealized: number }[];
  closed: OverviewTrade[];
  control: { entriesSuspended: boolean; updatedAt: string | null };
  core: { lastRebalanceDate: string | null; nextRebalanceDate: string | null };
}

export async function fetchRealOverview(): Promise<RealOverview> {
  const res = await fetch("/api/real/overview");
  if (!res.ok) throw new Error(`overview -> ${res.status}`);
  return (await res.json()) as RealOverview;
}

/** Accende o spegne l'interruttore degli ingressi reali (server/realControl.ts); lancia se la scrittura fallisce. */
export async function setEntriesSuspended(suspend: boolean): Promise<{ entriesSuspended: boolean; controlUpdatedAt: string | null }> {
  const res = await fetch("/api/debrief", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ suspend }),
  });
  if (!res.ok) throw new Error(`suspend -> ${res.status}`);
  return (await res.json()) as { entriesSuspended: boolean; controlUpdatedAt: string | null };
}
