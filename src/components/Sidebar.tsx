import { NavLink } from "react-router-dom";
import { useAppState } from "../context/AppState";

const NAV_ITEMS = [
  { to: "/", label: "Conto reale", end: true },
  { to: "/lab", label: "Laboratorio" },
  { to: "/storico", label: "Storico" },
  { to: "/come-funziona", label: "Come funziona" },
];

interface SidebarProps {
  mobileOpen: boolean;
  onNavigate: () => void;
}

export function Sidebar({ mobileOpen, onNavigate }: SidebarProps) {
  const { marketOpen, entriesSuspended, overviewStatus } = useAppState();

  return (
    <div className={`sidebar-panel${mobileOpen ? " open" : ""}`}>
      <div style={{ padding: "0 20px 24px", display: "flex", flexDirection: "column", gap: 4 }}>
        <div className="mono" style={{ fontSize: 14, fontWeight: 600, letterSpacing: "0.14em" }}>
          WHAD<span style={{ color: "var(--accent)" }}>·</span>TRADING
        </div>
        <div className="mono" style={{ fontSize: 10, letterSpacing: "0.1em", color: "var(--text-faint)" }}>
          ETF + COPPIE
        </div>
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: 2, padding: "0 10px" }}>
        {NAV_ITEMS.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.end}
            onClick={onNavigate}
            className={({ isActive }) => `sidebar-nav-item${isActive ? " active" : ""}`}
            style={{ display: "flex", alignItems: "center", gap: 10, padding: "9px 11px", borderRadius: 7, cursor: "pointer" }}
          >
            <div className="dot sidebar-nav-dot" />
            <div style={{ fontSize: 13, fontWeight: 500, letterSpacing: "0.01em" }}>{item.label}</div>
          </NavLink>
        ))}
      </div>

      <div style={{ flex: "1 1 auto", minHeight: 24 }} />

      <div style={{ padding: "0 16px" }}>
        <div style={{ border: "1px solid var(--border-main)", borderRadius: 9, padding: 12, display: "flex", flexDirection: "column", gap: 9 }}>
          <StatusLine
            label="Mercato"
            value={marketOpen == null ? "—" : marketOpen ? "APERTO" : "CHIUSO"}
            live={marketOpen === true}
          />
          <StatusLine
            label="Operatività"
            value={entriesSuspended == null ? "—" : entriesSuspended ? "SOSPESA" : "AUTOMATICA"}
            live={entriesSuspended === false}
            warn={entriesSuspended === true}
          />
          <StatusLine label="Alpaca (paper)" value={overviewStatus === "offline" ? "OFFLINE" : overviewStatus === "loading" ? "…" : "CONNESSO"} live={overviewStatus === "live"} warn={overviewStatus === "offline"} />
        </div>
      </div>
    </div>
  );
}

function StatusLine({ label, value, live, warn }: { label: string; value: string; live?: boolean; warn?: boolean }) {
  return (
    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
      <div style={{ fontSize: 12, color: "var(--text-secondary)" }}>{label}</div>
      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
        {live && <div className="dot dot-live" />}
        <div className="mono" style={{ fontSize: 10, color: warn ? "var(--amber-ink)" : live ? "var(--green-ink)" : "var(--text-faint)" }}>
          {value}
        </div>
      </div>
    </div>
  );
}
