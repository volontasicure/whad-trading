import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { fetchRealOverview, setEntriesSuspended, type RealOverview } from "../lib/realOverview";
import type { DataStatus } from "../types";

const OVERVIEW_POLL_MS = 30_000;

interface AppStateValue {
  /** Fotografia del conto reale (GET /api/real/overview); null finché non arriva la prima risposta. */
  overview: RealOverview | null;
  overviewStatus: DataStatus;
  /** Interruttore manuale degli ingressi reali; null finché non è noto. */
  entriesSuspended: boolean | null;
  toggleEntriesSuspended: () => Promise<void>;
  /** Mercato aperto/chiuso dal broker; null = non ancora noto (mai trattarlo come "chiuso"). */
  marketOpen: boolean | null;
}

const AppStateContext = createContext<AppStateValue | null>(null);

export function AppStateProvider({ children }: { children: ReactNode }) {
  const [overview, setOverview] = useState<RealOverview | null>(null);
  const [overviewStatus, setOverviewStatus] = useState<DataStatus>("loading");

  const load = useCallback(async () => {
    try {
      const o = await fetchRealOverview();
      setOverview(o);
      setOverviewStatus("live");
    } catch {
      // Endpoint non raggiungibile: si tengono gli ultimi dati validi, ma il badge segnala OFFLINE.
      setOverviewStatus("offline");
    }
  }, []);

  useEffect(() => {
    void load();
    const id = setInterval(load, OVERVIEW_POLL_MS);
    return () => clearInterval(id);
  }, [load]);

  const toggleEntriesSuspended = useCallback(async () => {
    if (!overview) return;
    const { entriesSuspended, controlUpdatedAt } = await setEntriesSuspended(!overview.control.entriesSuspended);
    setOverview((prev) => (prev ? { ...prev, control: { entriesSuspended, updatedAt: controlUpdatedAt } } : prev));
  }, [overview]);

  const value = useMemo<AppStateValue>(
    () => ({
      overview,
      overviewStatus,
      entriesSuspended: overview ? overview.control.entriesSuspended : null,
      toggleEntriesSuspended,
      marketOpen: overview ? overview.marketOpen : null,
    }),
    [overview, overviewStatus, toggleEntriesSuspended]
  );

  return <AppStateContext.Provider value={value}>{children}</AppStateContext.Provider>;
}

export function useAppState(): AppStateValue {
  const ctx = useContext(AppStateContext);
  if (!ctx) throw new Error("useAppState deve essere usato dentro AppStateProvider");
  return ctx;
}
