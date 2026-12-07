import { Link, useLocation } from "react-router-dom";
import { useAppState } from "../context/AppState";

/**
 * Avviso persistente su tutte le pagine quando gli ingressi sul conto reale sono SOSPESI a mano
 * (server/realControl.ts, dal 7/12/2026). Prima avvisava della conferma del debriefing mancante:
 * la conferma non è più un gate, il sistema opera da solo e questo è l'unico stato da segnalare.
 */
export function ConfirmBanner() {
  const { entriesSuspended } = useAppState();
  const location = useLocation();

  if (entriesSuspended !== true) return null;
  if (location.pathname === "/debriefing") return null;

  return (
    <div
      style={{
        padding: "9px 16px",
        background: "var(--amber-tint)",
        color: "var(--amber-ink)",
        borderBottom: "1px solid var(--border-main)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        gap: 8,
        flexWrap: "wrap",
        textAlign: "center",
      }}
    >
      <span style={{ fontSize: 12.5 }}>Ingressi sul conto reale sospesi a mano: niente nuove posizioni né ribilanciamento ETF (le uscite girano).</span>
      <Link to="/debriefing" className="mono" style={{ fontSize: 11, fontWeight: 600, letterSpacing: "0.05em", color: "inherit" }}>
        RIATTIVA →
      </Link>
    </div>
  );
}
