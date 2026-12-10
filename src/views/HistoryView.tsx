import { EquityChart } from "../components/EquityChart";
import { Header } from "../components/Header";
import { StatusBadge } from "../components/StatusBadge";
import { CardHead, Empty, GridRow, GridTable, Kpi, Note } from "../components/Ui";
import { useAppState } from "../context/AppState";
import { dateIt, money, pct, pnlColor, usd } from "../lib/format";
import { TradesTable } from "./RealView";

const DAY_COLS = "minmax(110px, 1fr) minmax(110px, 1fr) minmax(90px, 0.9fr) minmax(80px, 0.8fr)";

export function HistoryView() {
  const { overview: o, overviewStatus } = useAppState();
  const days = o ? o.history.map((h, i) => ({ ...h, change: i === 0 ? null : h.equity - o.history[i - 1].equity, prev: i === 0 ? null : o.history[i - 1].equity })) : [];
  const realizedTotal = o ? o.closed.reduce((s, t) => s + t.realized, 0) : 0;
  const wins = o ? o.closed.filter((t) => t.realized > 0).length : 0;
  const changes = days.filter((d) => d.change != null).map((d) => d.change!);
  const best = changes.length ? Math.max(...changes) : null;
  const worst = changes.length ? Math.min(...changes) : null;

  return (
    <>
      <Header kicker="CONTO REALE · DAL RIPRISTINO DEL 7 DIC 2026" title="Storico" badge={<StatusBadge status={overviewStatus} />} />
      <div style={{ padding: "22px 30px 40px", display: "flex", flexDirection: "column", gap: 18 }}>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 14 }}>
          <Kpi label="DAL RIPRISTINO" value={o?.sinceReset != null ? `${money(o.sinceReset)} $` : "—"} color={o?.sinceReset != null ? pnlColor(o.sinceReset) : undefined} sub={o?.baseline.equity ? `${pct((o.sinceReset! / o.baseline.equity) * 100, 2)} · realizzato + aperto` : ""} />
          <Kpi label="REALIZZATO" value={o ? `${money(realizedTotal)} $` : "—"} color={o ? pnlColor(realizedTotal) : undefined} sub={o ? `${o.closed.length} operazioni chiuse, ${wins} in utile` : ""} />
          <Kpi label="SEDUTA MIGLIORE" value={best != null ? `${money(best)} $` : "—"} color={best != null ? pnlColor(best) : undefined} sub="variazione del valore del conto" />
          <Kpi label="SEDUTA PEGGIORE" value={worst != null ? `${money(worst)} $` : "—"} color={worst != null ? pnlColor(worst) : undefined} sub="variazione del valore del conto" />
        </div>

        <div className="card" style={{ overflow: "hidden" }}>
          <CardHead title="Valore del conto" sub="Chiusura di ogni seduta; l'ultimo punto è il valore di adesso." />
          <div style={{ padding: "16px 18px 12px" }}>{o ? <EquityChart points={o.history} baseline={o.baseline.equity} height={170} /> : <Empty>Caricamento…</Empty>}</div>
        </div>

        <div style={{ display: "flex", flexWrap: "wrap", gap: 18, alignItems: "start" }}>
          <div className="card" style={{ overflow: "hidden", flex: "1 1 360px", minWidth: 0 }}>
            <CardHead title="Seduta per seduta" />
            <GridTable cols={DAY_COLS} minWidth={420} head={[{ label: "SEDUTA" }, { label: "VALORE", right: true }, { label: "VARIAZIONE", right: true }, { label: "%", right: true }]}>
              {[...days].reverse().map((d) => (
                <GridRow key={d.date} cols={DAY_COLS} height={40}>
                  <div className="mono" style={{ fontSize: 11.5, color: "var(--text-secondary-2)" }}>{dateIt(d.date)}{d.date === o?.baseline.date ? " · partenza" : ""}</div>
                  <div className="mono" style={{ fontSize: 12, textAlign: "right" }}>{usd(d.equity)}</div>
                  <div className="mono" style={{ fontSize: 12.5, textAlign: "right", color: d.change == null ? "var(--text-faint)" : pnlColor(d.change) }}>{d.change == null ? "—" : money(d.change)}</div>
                  <div className="mono" style={{ fontSize: 11.5, textAlign: "right", color: d.change == null ? "var(--text-faint)" : pnlColor(d.change) }}>{d.change == null || !d.prev ? "—" : pct((d.change / d.prev) * 100, 2)}</div>
                </GridRow>
              ))}
              {!o && <Empty>Caricamento…</Empty>}
            </GridTable>
            <Note>La seduta in corso cambia fino alla chiusura.</Note>
          </div>

          <div className="card" style={{ overflow: "hidden", flex: "2 1 520px", minWidth: 0 }}>
            <CardHead title="Operazioni chiuse" sub="Una coppia è una sola riga (le due gambe insieme); un ETF venduto al ribilanciamento è una riga per ETF." />
            <TradesTable trades={o?.closed ?? []} emptyText={o ? "Nessuna operazione chiusa dal ripristino." : "Caricamento…"} />
          </div>
        </div>

        <div style={{ fontSize: 11, color: "var(--text-faint)", lineHeight: 1.5 }}>
          Lo storico precedente al 7/12/2026 (sistema intraday ORB/VWAP, settembre-novembre) è conservato nell'archivio del database, non mostrato qui.
        </div>
      </div>
    </>
  );
}
