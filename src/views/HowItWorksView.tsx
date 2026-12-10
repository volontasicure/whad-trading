import type { ReactNode } from "react";
import { Header } from "../components/Header";
import { CardHead } from "../components/Ui";

// Pagina statica: come funziona il sistema, cosa dicono i backtest, cosa è stato spento e perché.
// Numeri da CLAUDE.md ("Ridisegno integrale", 22/10/2026) e da scripts/multiday-orb-vwap-test.ts (10/12/2026).

const ENGINES = [
  {
    name: "Trend ETF",
    weight: "50% del capitale",
    what: "Tiene un ETF solo se il suo prezzo è sopra la media delle ultime 150 sedute. Più peso agli ETF meno volatili, per una volatilità complessiva intorno al 12% l'anno.",
    when: "Ribilancia il primo giorno di borsa del mese.",
  },
  {
    name: "Rotazione ETF",
    weight: "50% del capitale",
    what: "Tiene i 5 ETF saliti di più negli ultimi 1, 3, 6 e 12 mesi (media), a peso uguale, solo se hanno reso più dei T-bill.",
    when: "Ribilancia il primo giorno di borsa del mese.",
  },
  {
    name: "Coppie (pairs)",
    weight: "sovrapposte 1×",
    what: "Due titoli dello stesso settore che di solito si muovono insieme: quando lo scarto diventa insolito compra il più debole e vende allo scoperto il più forte, per lo stesso importo.",
    when: "Entra e esce durante la giornata, controllato ogni 5 minuti.",
  },
];

const RULES: [string, ReactNode][] = [
  ["Automatico", "Il sistema gira da solo ogni 5 minuti in orario di borsa. Non serve confermare nulla al mattino."],
  ["Universo ETF", "12 ETF: azioni USA (SPY, QQQ, IWM), estere (EFA, EEM), immobiliare (VNQ), obbligazioni (TLT, IEF, LQD), oro (GLD), materie prime (DBC), dollaro (UUP). La parte non investita va in T-bill (BIL)."],
  ["Ribilanciamento", "Una volta al mese. Un ETF si tocca solo se il peso giusto si scosta di oltre il 20% da quello attuale, per non pagare costi inutili. Gli ETF non si chiudono mai a fine giornata."],
  ["Coppie: ingresso", "Quando lo scarto tra i due titoli supera 2 deviazioni standard della sua media degli ultimi ~6 mesi. Fino a 10 coppie; un titolo non può stare in due posizioni insieme."],
  ["Coppie: uscita", "Sempre le due gambe insieme: quando lo scarto rientra vicino alla media (0,3), con uno stop se si allarga oltre 6, e in ogni caso a fine della 40ª seduta (stop a tempo)."],
  ["Esposizione", "ETF fino al 100% del conto più le coppie; tetto complessivo 180% del conto (il limite del margine overnight è 200%). Oltre il tetto le nuove coppie si saltano."],
  ["Perdita giornaliera", "Se il conto perde più dell'1% rispetto alla chiusura di ieri, niente nuovi ingressi fino al giorno dopo. Le uscite continuano."],
  ["Sospensione", "Dalla pagina Conto reale puoi sospendere i nuovi ingressi e il ribilanciamento. Uscite, stop e stop a tempo girano sempre."],
  ["Parametri", "Scelti solo sugli anni precedenti e ricalibrati una volta l'anno, a gennaio. Mai ritoccati a metà anno inseguendo i risultati recenti."],
];

const BACKTEST = [
  ["Portafoglio attuale (ETF + coppie)", "13,8%", "1,10", "11,4%", true],
  ["Solo ETF (trend + rotazione)", "10,4%", "0,84", "11,8%", false],
  ["Solo coppie", "3,0%", "0,11", "5,9%", false],
  ["Vecchio sistema intraday (ORB + VWAP + coppie)", "−2,3%", "−1,60", "20,3%", false],
  ["S&P 500 (SPY), comprato e tenuto", "17,3%", "0,80", "33,8%", false],
  ["60% azioni / 40% obbligazioni", "10,8%", "0,73", "21,2%", false],
] as const;

const RETIRED = [
  ["ORB, in giornata", "−7,9%", "negativo in tutti i 10 anni"],
  ["VWAP, in giornata", "+1,6%", "tutto nel 2020; sotto i T-bill"],
  ["Rottura di più giorni, long e short", "+0,1 / +0,3%", "nessun vantaggio"],
  ["Ritorno alla media di più giorni, long e short", "−0,7%", "nessun vantaggio"],
  ["Le stesse, solo long", "+7,5 / +13,0%", "7-11 punti l'anno sotto il semplice possesso dei 40 titoli"],
];

export function HowItWorksView() {
  return (
    <>
      <Header kicker="IL SISTEMA IN BREVE" title="Come funziona" />
      <div style={{ padding: "22px 30px 40px", display: "flex", flexDirection: "column", gap: 18, maxWidth: 1180 }}>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: 14 }}>
          {ENGINES.map((e) => (
            <div key={e.name} className="card" style={{ padding: 18, display: "flex", flexDirection: "column", gap: 9 }}>
              <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
                <div style={{ fontSize: 16, fontWeight: 500 }}>{e.name}</div>
                <div className="mono" style={{ fontSize: 11, color: "var(--green-ink)" }}>{e.weight}</div>
              </div>
              <div style={{ fontSize: 12.5, lineHeight: 1.55, color: "var(--text-secondary)" }}>{e.what}</div>
              <div style={{ fontSize: 11.5, color: "var(--text-faint)" }}>{e.when}</div>
            </div>
          ))}
        </div>

        <div className="card" style={{ padding: "14px 18px", fontSize: 12.5, lineHeight: 1.6, color: "var(--text-secondary)" }}>
          Gli ETF usano tutto il capitale; le coppie si aggiungono sopra senza togliere spazio, perché ogni acquisto è finanziato dalla vendita allo scoperto dell'altro titolo. I due motori si muovono in modo quasi indipendente: gli ETF seguono i grandi mercati, le coppie guadagnano sugli scarti tra titoli simili.
        </div>

        <div className="card" style={{ overflow: "hidden" }}>
          <CardHead title="Regole di gestione" />
          {RULES.map(([k, v]) => (
            <div key={k} style={{ display: "grid", gridTemplateColumns: "minmax(130px, 0.32fr) minmax(0, 1fr)", gap: 16, padding: "12px 18px", borderBottom: "1px solid var(--border-subtle)" }}>
              <div style={{ fontSize: 12.5, fontWeight: 500 }}>{k}</div>
              <div style={{ fontSize: 12.5, lineHeight: 1.55, color: "var(--text-secondary)" }}>{v}</div>
            </div>
          ))}
        </div>

        <div className="card" style={{ overflow: "hidden" }}>
          <CardHead title="Cosa dice il backtest" sub="Simulazione 2019 - ottobre 2026 con parametri scelti solo sugli anni precedenti, al netto dei costi." />
          <div style={{ overflowX: "auto" }}>
            <div style={{ minWidth: 520, display: "grid", gridTemplateColumns: "minmax(220px, 1fr) repeat(3, minmax(80px, auto))", columnGap: 18 }}>
              {["", "REND./ANNO", "SHARPE*", "RIBASSO MAX"].map((h, i) => (
                <div key={i} className="table-header-cell" style={{ padding: "10px 0 8px", paddingLeft: i === 0 ? 18 : 0, paddingRight: i === 3 ? 18 : 0, textAlign: i ? "right" : "left", background: "var(--bg-subtle)", borderBottom: "1px solid var(--border-divider)" }}>
                  {h}
                </div>
              ))}
              {BACKTEST.map(([n, a, b, c, hl]) => (
                <div key={n} style={{ display: "contents" }}>
                  <div style={{ fontSize: 12.5, padding: "10px 0 10px 18px", fontWeight: hl ? 500 : 400, borderBottom: "1px solid var(--border-subtle)" }}>{n}</div>
                  <div className="mono" style={{ fontSize: 12.5, textAlign: "right", padding: "10px 0", fontWeight: hl ? 500 : 400, borderBottom: "1px solid var(--border-subtle)" }}>{a}</div>
                  <div className="mono" style={{ fontSize: 12.5, textAlign: "right", padding: "10px 0", borderBottom: "1px solid var(--border-subtle)" }}>{b}</div>
                  <div className="mono" style={{ fontSize: 12.5, textAlign: "right", padding: "10px 18px 10px 0", borderBottom: "1px solid var(--border-subtle)" }}>{c}</div>
                </div>
              ))}
            </div>
          </div>
          <div style={{ padding: "12px 18px", fontSize: 11.5, lineHeight: 1.55, color: "var(--text-faint)" }}>
            * Sharpe sul rendimento in eccesso dei T-bill. Anni del portafoglio attuale: 2019 +13%, 2020 +14%, 2021 +16%, 2022 +7% (S&amp;P 500 −18%), 2023 +7%, 2024 +12%, 2025 +25%, 2026 +15%. Rende meno dell'S&amp;P 500 nei mercati in forte rialzo; il suo pregio è il ribasso massimo dimezzato. Gran parte del rendimento è premio al rischio gestito, non un vantaggio dimostrato. Una sola storia di mercato: non è una promessa.
          </div>
        </div>

        <div className="card" style={{ overflow: "hidden" }}>
          <CardHead title="Strategie spente e perché" sub="ORB e VWAP facevano trading in giornata sui 40 titoli più grandi d'America. Spente il 22/10/2026; il codice resta, ma servono prove nuove per riaccenderle." />
          <div style={{ overflowX: "auto" }}>
            <div style={{ minWidth: 560, display: "grid", gridTemplateColumns: "minmax(240px, 1.2fr) minmax(110px, auto) minmax(200px, 1fr)", columnGap: 18 }}>
              {["VERSIONE PROVATA (2016-2026)", "REND./ANNO", "ESITO"].map((h, i) => (
                <div key={i} className="table-header-cell" style={{ padding: "10px 0 8px", paddingLeft: i === 0 ? 18 : 0, paddingRight: i === 2 ? 18 : 0, textAlign: i === 1 ? "right" : "left", background: "var(--bg-subtle)", borderBottom: "1px solid var(--border-divider)" }}>
                  {h}
                </div>
              ))}
              {RETIRED.map(([n, r, e]) => (
                <div key={n} style={{ display: "contents" }}>
                  <div style={{ fontSize: 12.5, padding: "10px 0 10px 18px", borderBottom: "1px solid var(--border-subtle)" }}>{n}</div>
                  <div className="mono" style={{ fontSize: 12.5, textAlign: "right", padding: "10px 0", borderBottom: "1px solid var(--border-subtle)" }}>{r}</div>
                  <div style={{ fontSize: 12, padding: "10px 18px 10px 0", color: "var(--text-secondary)", borderBottom: "1px solid var(--border-subtle)" }}>{e}</div>
                </div>
              ))}
            </div>
          </div>
          <div style={{ padding: "12px 18px", fontSize: 12, lineHeight: 1.6, color: "var(--text-secondary)" }}>
            In giornata, su titoli così seguiti, il margine di prezzo è più piccolo dei costi di esecuzione: decine di operazioni al giorno se lo mangiano tutto. Allungare l'orizzonte riduce i costi ma non crea un vantaggio: le versioni long e short rendono zero. Quelle solo long sembrano positive solo perché questi 40 titoli sono i vincitori di oggi, e restano comunque molto sotto il semplice possesso. L'unica idea che regge, seguire il trend, è già nel portafoglio con il Trend ETF, su mercati più diversi tra loro.
          </div>
        </div>

        <div style={{ fontSize: 11, color: "var(--text-faint)", lineHeight: 1.55 }}>
          Conto di prova (paper trading su Alpaca): nessun capitale vero. Risultati storici di simulazione, non una consulenza di investimento.
        </div>
      </div>
    </>
  );
}
