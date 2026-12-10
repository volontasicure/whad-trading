import { useState } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import { ConfirmBanner } from "./components/ConfirmBanner";
import { Sidebar } from "./components/Sidebar";
import { AppStateProvider } from "./context/AppState";
import { RealView } from "./views/RealView";
import { LabView } from "./views/LabView";
import { HistoryView } from "./views/HistoryView";
import { HowItWorksView } from "./views/HowItWorksView";

export default function App() {
  const [navOpen, setNavOpen] = useState(false);

  return (
    <AppStateProvider>
      <div className="app-shell">
        <div className="mobile-topbar">
          <button className="mobile-nav-toggle" onClick={() => setNavOpen(true)} aria-label="Apri il menu">
            ☰
          </button>
          <div className="mono" style={{ fontSize: 13, fontWeight: 600, letterSpacing: "0.14em" }}>
            WHAD<span style={{ color: "var(--accent)" }}>·</span>TRADING
          </div>
        </div>
        <div className={`mobile-nav-overlay${navOpen ? " open" : ""}`} onClick={() => setNavOpen(false)} />
        <Sidebar mobileOpen={navOpen} onNavigate={() => setNavOpen(false)} />
        <div style={{ flex: "1 1 auto", minWidth: 0, display: "flex", flexDirection: "column" }}>
          <ConfirmBanner />
          <Routes>
            <Route path="/" element={<RealView />} />
            <Route path="/lab" element={<LabView />} />
            <Route path="/storico" element={<HistoryView />} />
            <Route path="/come-funziona" element={<HowItWorksView />} />
            {/* Indirizzi delle pagine tolte il 10/12/2026: rimandano alla pagina che ne ha preso il posto. */}
            <Route path="/reale" element={<Navigate to="/" replace />} />
            <Route path="/debriefing" element={<Navigate to="/" replace />} />
            <Route path="/trend" element={<Navigate to="/lab" replace />} />
            <Route path="/regole" element={<Navigate to="/come-funziona" replace />} />
            <Route path="/strategie/*" element={<Navigate to="/come-funziona" replace />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </div>
      </div>
    </AppStateProvider>
  );
}
