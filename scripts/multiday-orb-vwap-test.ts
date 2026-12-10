// Ricerca (10/12/2026), nessun codice di produzione: ORB e VWAP erano negativi in giornata. Le STESSE idee su un
// orizzonte di giorni/settimane tornano interessanti?
//   ORB  = "rottura di un range"  -> su più giorni: rottura del massimo/minimo delle ultime N chiusure (Donchian)
//   VWAP = "ritorno alla media dopo un eccesso" -> su più giorni: titolo lontano dalla media a 20 sedute con RSI
//          giornaliero estremo, uscita al rientro sulla media o dopo un tempo massimo
// Varianti fissate PRIMA di guardare i risultati, tutte riportate:
//   BO20LS  rottura 20 sedute, uscita sulla rottura opposta a 10, long e short
//   BO20L   come sopra, solo long
//   BO55LS  rottura 55 sedute, uscita a 20 (regole "turtle"), long e short
//   MR5LS   distanza dalla media 20 >= 5% e RSI14 <30 (long) / >70 (short), uscita a media o 10 sedute, long e short
//   MR5L    come sopra, solo long
//   MR3L    soglia 3%, solo long
// Sizing: slot fissi da 1/20 del capitale (max 20 posizioni), più forti per primi; liquidità a rendimento T-bill (BIL).
// Costi 0,023% per lato + prestito titoli 0,5%/anno sugli short. Segnale sulla chiusura, esecuzione alla chiusura dopo.
// Distorsione da sopravvivenza: i 40 titoli sono i vincitori di oggi, quindi il SOLO LONG è gonfiato: confrontarlo con
// EW40 (i 40 a peso uguale). Il long-short ne risente molto meno.
// Dati: cache %TEMP%/trader/stock_daily_2015_2026.json (scripts/stock-selection-test.ts), nessuna query al DB.
// Uso: npx tsx scripts/multiday-orb-vwap-test.ts
import { readFileSync } from "node:fs";
import path from "node:path";
import { tmpdir } from "node:os";
const { UNIVERSE_SYMBOLS } = await import("../server/universe.js");

const COST = 0.00023, BORROW = 0.005 / 252, SLOTS = 20;
const bars: Record<string, { t: string; c: number }[]> = JSON.parse(readFileSync(path.join(tmpdir(), "trader", "stock_daily_2015_2026.json"), "utf8"));
const dates = bars.SPY.map((b) => b.t);
const N = dates.length;
const align = (s: string) => { const m = new Map((bars[s] ?? []).map((b) => [b.t, b.c])); let l: number | null = null; return dates.map((d) => (m.has(d) ? (l = m.get(d)!) : l)); };
const SY = [...UNIVERSE_SYMBOLS];
const px: Record<string, (number | null)[]> = Object.fromEntries([...SY, "SPY", "BIL"].map((s) => [s, align(s)]));
const START = dates.findIndex((d) => d >= "2016-07-01");

function rsi(a: (number | null)[], i: number, n = 14) { let g = 0, l = 0; for (let k = i - n + 1; k <= i; k++) { const d = a[k]! - a[k - 1]!; if (d > 0) g += d; else l -= d; } return l === 0 ? 100 : 100 - 100 / (1 + g / l); }
const mean = (a: (number | null)[], i: number, n: number) => { let s = 0; for (let k = i - n + 1; k <= i; k++) s += a[k]!; return s / n; };
const hi = (a: (number | null)[], i: number, n: number) => { let m = -Infinity; for (let k = i - n; k < i; k++) m = Math.max(m, a[k]!); return m; };
const lo = (a: (number | null)[], i: number, n: number) => { let m = Infinity; for (let k = i - n; k < i; k++) m = Math.min(m, a[k]!); return m; };

type Pos = { s: string; side: 1 | -1; entryIdx: number };
type Rule = {
  entry: (s: string, i: number) => { side: 1 | -1; score: number } | null;
  exit: (p: Pos, i: number) => boolean;
};

function breakout(nIn: number, nOut: number, longOnly: boolean): Rule {
  return {
    entry: (s, i) => { const a = px[s]; if (a[i - nIn] == null) return null; const c = a[i]!;
      const h = hi(a, i, nIn), l = lo(a, i, nIn);
      if (c > h) return { side: 1, score: c / h - 1 };
      if (!longOnly && c < l) return { side: -1, score: 1 - c / l };
      return null; },
    exit: (p, i) => { const a = px[p.s]; const c = a[i]!; return p.side === 1 ? c < lo(a, i, nOut) : c > hi(a, i, nOut); },
  };
}
function meanRev(dist: number, longOnly: boolean): Rule {
  return {
    entry: (s, i) => { const a = px[s]; if (a[i - 21] == null) return null; const c = a[i]!, m = mean(a, i, 20), r = rsi(a, i);
      const d = c / m - 1;
      if (d <= -dist && r < 30) return { side: 1, score: -d };
      if (!longOnly && d >= dist && r > 70) return { side: -1, score: d };
      return null; },
    exit: (p, i) => { const a = px[p.s]; const c = a[i]!, m = mean(a, i, 20); return i - p.entryIdx >= 10 || (p.side === 1 ? c >= m : c <= m); },
  };
}

function run(rule: Rule) {
  const ret: number[] = []; let open: Pos[] = []; let trades = 0, wins = 0; let tradeR: number[] = [];
  const entryPx = new Map<Pos, number>();
  let pending: { s: string; side: 1 | -1 }[] = [];
  for (let i = START; i < N; i++) {
    // P&L di oggi sulle posizioni aperte ieri + nuove entrate eseguite alla chiusura di oggi (P&L da domani)
    let r = 0; const w = 1 / SLOTS;
    for (const p of open) { const a = px[p.s]; r += w * p.side * (a[i]! / a[i - 1]! - 1) - (p.side === -1 ? w * BORROW : 0); }
    const cash = 1 - open.length * w; r += cash * (px.BIL[i]! / px.BIL[i - 1]! - 1);
    // uscite decise ieri sera: eseguite ora alla chiusura di oggi? -> per semplicità segnale e esecuzione alla chiusura di oggi
    const keep: Pos[] = [];
    for (const p of open) {
      if (rule.exit(p, i)) { r -= w * COST; trades++; const tr = p.side * (px[p.s][i]! / entryPx.get(p)! - 1); tradeR.push(tr); if (tr > 0) wins++; }
      else keep.push(p);
    }
    open = keep;
    // ingressi della sera prima (pending) eseguiti alla chiusura di oggi
    for (const e of pending) { if (open.length >= SLOTS || open.some((p) => p.s === e.s)) continue; const p: Pos = { s: e.s, side: e.side, entryIdx: i }; open.push(p); entryPx.set(p, px[e.s][i]!); r -= w * COST; }
    // segnali di oggi -> eseguiti domani
    const sig: { s: string; side: 1 | -1; score: number }[] = [];
    for (const s of SY) { if (px[s][i] == null || px[s][i - 60] == null || open.some((p) => p.s === s)) continue; const e = rule.entry(s, i); if (e) sig.push({ s, ...e }); }
    sig.sort((a, b) => b.score - a.score);
    pending = sig.slice(0, Math.max(0, SLOTS - open.length));
    ret.push(r);
  }
  return { ret, trades, wins, avgTrade: tradeR.reduce((a, b) => a + b, 0) / Math.max(1, tradeR.length) };
}

function bench(kind: "EW40" | "SPY" | "BIL") {
  const ret: number[] = [];
  for (let i = START; i < N; i++) {
    if (kind === "EW40") { let s = 0, n = 0; for (const x of SY) { const a = px[x]; if (a[i] != null && a[i - 1] != null) { s += a[i]! / a[i - 1]! - 1; n++; } } ret.push(s / n); }
    else ret.push(px[kind][i]! / px[kind][i - 1]! - 1);
  }
  return ret;
}

const bil = bench("BIL"), ew = bench("EW40");
function stats(ret: number[], from = 0, to = ret.length) {
  const r = ret.slice(from, to), b = bil.slice(from, to), e = ew.slice(from, to);
  const yrs = r.length / 252; let eq = 1, pk = 1, dd = 0; for (const x of r) { eq *= 1 + x; pk = Math.max(pk, eq); dd = Math.max(dd, 1 - eq / pk); }
  const ex = r.map((x, k) => x - b[k]); const m = ex.reduce((a, c) => a + c, 0) / ex.length; const sd = Math.sqrt(ex.reduce((a, c) => a + (c - m) ** 2, 0) / ex.length);
  const rel = r.map((x, k) => x - e[k]); const mr = rel.reduce((a, c) => a + c, 0) / rel.length; const sr = Math.sqrt(rel.reduce((a, c) => a + (c - mr) ** 2, 0) / rel.length);
  return { cagr: eq ** (1 / yrs) - 1, sharpe: (m / sd) * Math.sqrt(252), t: (m / sd) * Math.sqrt(r.length), dd, vsEW: mr * 252, tEW: (mr / sr) * Math.sqrt(r.length) };
}
const f = (x: number, d = 1) => (x * 100).toFixed(d).padStart(6) + "%";
const half = dates.slice(START).findIndex((d) => d >= "2021-07-01");
const rows: [string, Rule | null, number[] | null][] = [
  ["BO20LS breakout 20/10 L+S", breakout(20, 10, false), null],
  ["BO20L  breakout 20/10 long", breakout(20, 10, true), null],
  ["BO55LS breakout 55/20 L+S", breakout(55, 20, false), null],
  ["MR5LS  media-rev 5% L+S", meanRev(0.05, false), null],
  ["MR5L   media-rev 5% long", meanRev(0.05, true), null],
  ["MR3L   media-rev 3% long", meanRev(0.03, true), null],
  ["EW40   40 titoli peso uguale", null, ew],
  ["SPY", null, bench("SPY")],
];
console.log(`Periodo ${dates[START]} -> ${dates[N - 1]} (${N - START} sedute)`);
console.log("Variante                       rend/a  Sharpe*  t     DD    | vs EW40/a  t  | 1a metà  2a metà | trade  vinti  medio");
for (const [name, rule, fixed] of rows) {
  const res = rule ? run(rule) : null; const ret = res ? res.ret : fixed!;
  const a = stats(ret), h1 = stats(ret, 0, half), h2 = stats(ret, half);
  console.log(`${name.padEnd(30)} ${f(a.cagr)} ${a.sharpe.toFixed(2).padStart(6)} ${a.t.toFixed(1).padStart(5)} ${f(a.dd, 0)} | ${f(a.vsEW)} ${a.tEW.toFixed(1).padStart(5)} | ${f(h1.cagr)} ${f(h2.cagr)} | ${res ? String(res.trades).padStart(5) + " " + f(res.wins / Math.max(1, res.trades), 0) + " " + f(res.avgTrade, 2) : ""}`);
}
console.log("* Sharpe e t sul rendimento in eccesso dei T-bill (BIL). 'vs EW40' = eccesso annuo sui 40 titoli a peso uguale.");
