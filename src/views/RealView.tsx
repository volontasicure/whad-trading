import { Link } from "react-router-dom";
import { EquityChart } from "../components/EquityChart";
import { Header } from "../components/Header";
import { StatusBadge } from "../components/StatusBadge";
import { CardHead, Empty, GridRow, GridTable, Kpi, Note, Tag } from "../components/Ui";
import { useAppState } from "../context/AppState";
import { ETF_NAMES, dateIt, dec, money, pct, pnlColor, usd } from "../lib/format";

const ETF_COLS = "minmax(160px, 1.6fr) minmax(70px, 0.7fr) minmax(90px, 0.9fr) minmax(70px, 0.7fr) minmax(90px, 0.9fr)";
const PAIR_COLS = "minmax(170px, 1.6fr) minmax(120px, 1.1fr) minmax(100px, 0.9fr) minmax(80px, 0.7fr) minmax(70px, 0.7fr)";
const TRADE_COLS = "minmax(90px, 0.7fr) minmax(70px, 0.5fr) minmax(170px, 1.5fr) minmax(150px, 1.3fr) minmax(80px, 0.7fr)";

export function RealView() {
  const { overview: o, overviewStatus, entriesSuspended, toggleEntriesSuspended } = useAppState();
  const today = new Date().toLocaleDateString("it-IT", { day: "numeric", month: "short", year: "numeric" });

  const etfRisk = o ? o.etf.filter((e) => e.symbol !== "BIL").reduce((s, e) => s + e.weightPct, 0) : 0;
  const bil = o?.etf.find((e) => e.symbol === "BIL")?.weightPct ?? 0;
  const pairsUnreal = o ? o.pairs.reduce((s, p) => s + p.unrealized, 0) : 0;
  const etfUnreal = o ? o.etf.reduce((s, e) => s + e.unrealized, 0) : 0;
  const nextExpiry = o?.pairs.map((p) => p.expiryDate).filter((d): d is string => d != null).sort()[0] ?? null;

  return (
    <>
      <Header
        kicker="CONTO REALE · ALPACA PAPER"
        title="Il portafoglio oggi"
        badge={<StatusBadge status={overviewStatus} title={overviewStatus === "offline" ? "Conto non raggiungibile: dati dell'ultima lettura riuscita" : "Dati dal conto Alpaca, aggiornati ogni 30 secondi"} />}
        stats={[
          { label: "OGGI", value: today },
          { label: "MERCATO", value: o?.marketOpen == null ? "—" : o.marketOpen ? "aperto" : "chiuso" },
          { label: "AGGIORNATO", value: o ? new Date(o.asOf).toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" }) : "—" },
        ]}
      />

      <div style={{ padding: "22px 30px 40px", display: "flex", flexDirection: "column", gap: 18 }}>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))", gap: 14 }}>
          <Kpi label="VALORE DEL CONTO" value={o ? usd(o.equity) : "—"} sub="equity: liquidità + posizioni a prezzo di mercato" />
          <Kpi
            label="OGGI"
            value={o ? `${money(o.dayChange)} $` : "—"}
            color={o ? pnlColor(o.dayChange) : undefined}
            sub={o && o.lastEquity > 0 ? `${pct((o.dayChange / o.lastEquity) * 100, 2)} sulla chiusura di ieri` : ""}
          />
          <Kpi
            label="DAL RIPRISTINO"
            value={o?.sinceReset != null ? `${money(o.sinceReset)} $` : "—"}
            color={o?.sinceReset != null ? pnlColor(o.sinceReset) : undefined}
            sub={o?.baseline.equity ? `${pct((o.sinceReset! / o.baseline.equity) * 100, 2)} dalla chiusura del ${dateIt(o.baseline.date)}` : "dalla chiusura del 7 dic 2026"}
          />
          <Kpi
            label="ESPOSIZIONE LORDA"
            value={o ? `${dec(o.grossPct, 0)}%` : "—"}
            color={o && o.grossPct > o.maxGrossPct ? "var(--red-ink)" : undefined}
            sub={o ? `ETF ${dec(o.etfPct, 0)}% + coppie ${dec(o.pairsGrossPct, 0)}% · tetto ${dec(o.maxGrossPct, 0)}%` : ""}
          />
        </div>

        <div style={{ display: "flex", flexWrap: "wrap", gap: 18, alignItems: "stretch" }}>
          <div className="card" style={{ overflow: "hidden", flex: "2 1 460px", minWidth: 0 }}>
            <CardHead title="Andamento dal ripristino" sub={o?.baseline.equity ? `Linea tratteggiata: ${usd(o.baseline.equity)} alla chiusura del ${dateIt(o.baseline.date)}. Un punto per seduta, l'ultimo è il valore di adesso.` : undefined} />
            <div style={{ padding: "16px 18px 12px" }}>{o ? <EquityChart points={o.history} baseline={o.baseline.equity} /> : <Empty>Caricamento…</Empty>}</div>
          </div>

          <div className="card" style={{ padding: 18, display: "flex", flexDirection: "column", gap: 14, minWidth: 0, flex: "1 1 280px" }}>
            <div className="mono" style={{ fontSize: 10, letterSpacing: "0.13em", color: "var(--text-faint)" }}>
              OPERATIVITÀ
            </div>
            <div style={{ fontSize: 19, fontWeight: 500, letterSpacing: "-0.01em" }}>{entriesSuspended == null ? "—" : entriesSuspended ? "Ingressi sospesi" : "Automatica"}</div>
            <div style={{ fontSize: 12, color: "var(--text-secondary)", lineHeight: 1.5 }}>
              {entriesSuspended
                ? "Nessuna nuova coppia e nessun ribilanciamento ETF finché non riattivi. Uscite, stop a tempo e chiusure continuano a girare."
                : "Il sistema apre e chiude da solo, ogni 5 minuti in orario di borsa. Sospendere blocca solo i nuovi ingressi: le uscite girano sempre."}
            </div>
            <div
              className={entriesSuspended ? "btn-primary" : "btn-secondary"}
              style={{ textAlign: "center", padding: "10px 14px", opacity: entriesSuspended == null ? 0.5 : 1 }}
              onClick={() => {
                if (entriesSuspended == null) return;
                if (!window.confirm(entriesSuspended ? "Riattivare gli ingressi sul conto reale?" : "Sospendere i nuovi ingressi sul conto reale? Le uscite continuano a girare.")) return;
                toggleEntriesSuspended().catch(() => window.alert("Scrittura non riuscita: riprova."));
              }}
            >
              {entriesSuspended ? "Riattiva gli ingressi" : "Sospendi gli ingressi"}
            </div>
            <div style={{ borderTop: "1px solid var(--border-divider)", paddingTop: 12, display: "flex", flexDirection: "column", gap: 8 }}>
              <InfoLine label="Prossimo ribilanciamento ETF" value={dateIt(o?.core.nextRebalanceDate)} />
              <InfoLine label="Prossima coppia in scadenza" value={nextExpiry ? dateIt(nextExpiry) : "—"} />
              <InfoLine label="Limite di perdita giornaliera" value="−1% (stop ai nuovi ingressi)" />
            </div>
          </div>
        </div>

        {o && o.unmatched.length > 0 && (
          <div className="card" style={{ padding: "12px 18px", borderColor: "var(--red-tint)", background: "var(--red-tint)", fontSize: 12.5, color: "var(--red-ink)" }}>
            Posizioni sul broker senza riga nel database: {o.unmatched.map((u) => `${u.symbol} ${u.qty}`).join(", ")}. Da controllare.
          </div>
        )}

        <div className="card" style={{ overflow: "hidden" }}>
          <CardHead
            title="Portafoglio ETF"
            sub={`${dec(etfRisk, 0)}% in ETF di rischio, ${dec(bil, 0)}% in T-bill. Metà trend, metà rotazione; si ribilancia solo il primo giorno di borsa del mese.`}
            right={o ? <span className="mono" style={{ fontSize: 12.5, color: pnlColor(etfUnreal) }}>{money(etfUnreal)} $</span> : undefined}
          />
          <GridTable cols={ETF_COLS} minWidth={560} head={[{ label: "ETF" }, { label: "QUANTITÀ", right: true }, { label: "VALORE", right: true }, { label: "PESO", right: true }, { label: "P&L APERTO", right: true }]}>
            {o?.etf.map((e) => (
              <GridRow key={e.symbol} cols={ETF_COLS}>
                <div style={{ display: "flex", flexDirection: "column", gap: 1, minWidth: 0 }}>
                  <div className="mono" style={{ fontSize: 12.5, fontWeight: 500 }}>{e.symbol}</div>
                  <div style={{ fontSize: 10.5, color: "var(--text-faint)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{ETF_NAMES[e.symbol] ?? ""}</div>
                </div>
                <div className="mono" style={{ fontSize: 12, textAlign: "right" }}>{e.qty.toLocaleString("it-IT")}</div>
                <div className="mono" style={{ fontSize: 12, textAlign: "right" }}>{usd(e.value)}</div>
                <WeightCell pctValue={e.weightPct} />
                <div className="mono" style={{ fontSize: 12.5, textAlign: "right", color: pnlColor(e.unrealized) }}>{money(e.unrealized)}</div>
              </GridRow>
            ))}
            {o && o.etf.length === 0 && <Empty>Nessun ETF in portafoglio: si comprano al prossimo ribilanciamento mensile.</Empty>}
            {!o && <Empty>{overviewStatus === "offline" ? "Conto non raggiungibile." : "Caricamento…"}</Empty>}
          </GridTable>
          {o?.core.lastRebalanceDate && <Note>Ultimo ribilanciamento il {dateIt(o.core.lastRebalanceDate)}. Gli ETF non si chiudono a fine giornata; un peso si corregge solo se si scosta di oltre il 20% dall'obiettivo.</Note>}
        </div>

        <div className="card" style={{ overflow: "hidden" }}>
          <CardHead
            title="Coppie (pairs)"
            sub="Due titoli dello stesso settore: compra il più debole, vende allo scoperto il più forte. Si chiudono insieme quando lo scarto rientra, o al più tardi dopo 40 sedute."
            right={o ? <span className="mono" style={{ fontSize: 12.5, color: pnlColor(pairsUnreal) }}>{money(pairsUnreal)} $</span> : undefined}
          />
          <GridTable cols={PAIR_COLS} minWidth={600} head={[{ label: "COPPIA" }, { label: "SEDUTE" }, { label: "CHIUDE ENTRO" }, { label: "LORDO", right: true }, { label: "P&L", right: true }]}>
            {o?.pairs.map((p) => {
              const near = p.maxSessions - p.sessionsHeld <= 2;
              return (
                <GridRow key={p.pairKey} cols={PAIR_COLS} height={52}>
                  <div style={{ display: "flex", flexDirection: "column", gap: 4, padding: "6px 0" }}>
                    {p.legs.map((l) => (
                      <div key={l.symbol} style={{ display: "flex", alignItems: "center", gap: 7 }}>
                        <span className={`chip ${l.side === "LONG" ? "chip-long" : "chip-short"}`}>{l.side === "LONG" ? "COMPRA" : "VENDE"}</span>
                        <span className="mono" style={{ fontSize: 12.5, fontWeight: 500 }}>{l.symbol}</span>
                        <span className="mono" style={{ fontSize: 10.5, color: "var(--text-faint)" }}>{l.qty} pz</span>
                      </div>
                    ))}
                  </div>
                  <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                    <SessionsBar held={p.sessionsHeld} max={p.maxSessions} />
                    <span className="mono" style={{ fontSize: 10.5, color: "var(--text-faint)", whiteSpace: "nowrap" }}>aperta il {dateIt(p.entryDate)}</span>
                  </div>
                  <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-start", gap: 4 }}>
                    <span className="mono" style={{ fontSize: 11.5, whiteSpace: "nowrap" }}>{dateIt(p.expiryDate)}</span>
                    {near && <Tag tone="amber">STOP A TEMPO</Tag>}
                  </div>
                  <div className="mono" style={{ fontSize: 12, textAlign: "right", color: "var(--text-secondary-2)" }}>{usd(p.gross)}</div>
                  <div className="mono" style={{ fontSize: 12.5, textAlign: "right", color: pnlColor(p.unrealized) }}>{money(p.unrealized)}</div>
                </GridRow>
              );
            })}
            {o && o.pairs.length === 0 && <Empty>Nessuna coppia aperta: se ne apre una quando lo scarto tra due titoli diventa insolito.</Empty>}
            {!o && <Empty>{overviewStatus === "offline" ? "Conto non raggiungibile." : "Caricamento…"}</Empty>}
          </GridTable>
          <Note>"Chiude entro" è l'ultima seduta: a fine giornata scatta lo stop a tempo se lo scarto non è rientrato prima. Le coppie possono chiudersi in qualunque momento della giornata.</Note>
        </div>

        <div className="card" style={{ overflow: "hidden" }}>
          <CardHead title="Operazioni chiuse" sub={`Dal ripristino del ${dateIt(o?.baseline.date ?? "2026-12-07")}, le più recenti per prime.`} right={<Link to="/storico" className="mono" style={{ fontSize: 11, color: "var(--text-secondary)" }}>STORICO →</Link>} />
          <TradesTable trades={(o?.closed ?? []).slice(0, 8)} emptyText={o ? "Nessuna operazione chiusa ancora. La prima sarà probabilmente lo stop a tempo di una delle coppie più vecchie." : "Caricamento…"} />
        </div>
      </div>
    </>
  );
}

export function TradesTable({ trades, emptyText }: { trades: { date: string; strategy: string; label: string; reason: string; realized: number }[]; emptyText: string }) {
  return (
    <GridTable cols={TRADE_COLS} minWidth={620} head={[{ label: "DATA" }, { label: "TIPO" }, { label: "POSIZIONE" }, { label: "MOTIVO" }, { label: "RISULTATO", right: true }]}>
      {trades.map((t, i) => (
        <GridRow key={`${t.date}-${t.label}-${i}`} cols={TRADE_COLS} height={42}>
          <div className="mono" style={{ fontSize: 11.5, color: "var(--text-secondary-2)" }}>{dateIt(t.date)}</div>
          <div>
            <Tag>{t.strategy === "pairs" ? "COPPIA" : t.strategy === "etf" ? "ETF" : "ALTRO"}</Tag>
          </div>
          <div className="mono" style={{ fontSize: 12 }}>{t.label}</div>
          <div style={{ fontSize: 12, color: "var(--text-secondary)" }}>{t.reason}</div>
          <div className="mono" style={{ fontSize: 12.5, textAlign: "right", color: pnlColor(t.realized) }}>{money(t.realized)}</div>
        </GridRow>
      ))}
      {trades.length === 0 && <Empty>{emptyText}</Empty>}
    </GridTable>
  );
}

function WeightCell({ pctValue }: { pctValue: number }) {
  return (
    <div style={{ display: "flex", alignItems: "center", justifyContent: "flex-end", gap: 8 }}>
      <div style={{ width: 40, height: 5, borderRadius: 3, background: "var(--fill-neutral)", overflow: "hidden" }}>
        <div style={{ width: `${Math.min(100, Math.max(0, pctValue))}%`, height: 5, background: "var(--accent)" }} />
      </div>
      <span className="mono" style={{ fontSize: 12, minWidth: 40, textAlign: "right" }}>{dec(pctValue, 1)}%</span>
    </div>
  );
}

function SessionsBar({ held, max }: { held: number; max: number }) {
  const ratio = Math.min(1, held / max);
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
      <div style={{ width: 60, height: 5, borderRadius: 3, background: "var(--fill-neutral)", overflow: "hidden" }}>
        <div style={{ width: `${ratio * 100}%`, height: 5, background: ratio >= 0.95 ? "var(--amber-ink)" : "var(--accent)" }} />
      </div>
      <span className="mono" style={{ fontSize: 11.5, whiteSpace: "nowrap" }}>
        {held}/{max}
      </span>
    </div>
  );
}

function InfoLine({ label, value }: { label: string; value: string }) {
  return (
    <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 10 }}>
      <div style={{ fontSize: 11.5, color: "var(--text-secondary-2)" }}>{label}</div>
      <div className="mono" style={{ fontSize: 11.5, textAlign: "right" }}>{value}</div>
    </div>
  );
}
