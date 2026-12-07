// Ricerca (7/12/2026), nessun codice di produzione: una selezione di 10 titoli A REGOLE FISSE tra i 40 dell'universo
// regge su 10 anni? Alternativa sistematica e verificabile alla scelta "a giudizio" dei 10 titoli con più prospettive.
//
// Varianti fissate PRIMA di guardare i risultati, tutte riportate:
//   M12  top 10 per momentum 12-1 mesi (rendimento da 252 a 21 sedute fa), peso uguale, ribilanciamento mensile
//   M6   top 10 per momentum 6 mesi, mensile
//   MRA  top 10 per momentum 12-1 diviso volatilità a 63 sedute, mensile
//   M12F M12 con filtro di mercato: se SPY è sotto la media a 200 sedute, tutto in T-bill (BIL)
//   LV   top 10 a volatilità più bassa (63 sedute), mensile
//   M12W M12 ribilanciato ogni 5 sedute (l'orizzonte di 5 giorni proposto)
//   REV5 top 10 peggiori delle ultime 5 sedute, ribilanciamento ogni 5 sedute (reversal a 5 giorni)
// Riferimenti: EW40 (i 40 titoli a peso uguale, mensile), SPY, BIL.
//
// ATTENZIONE, distorsione da sopravvivenza: i 40 titoli sono le grandi società di OGGI, scelte anche perché sono
// andate bene. Qualunque portafoglio long su di loro nel passato è gonfiato. Per questo il confronto che conta è
// CONTRO EW40 (stessa distorsione): eccesso di rendimento, information ratio, t.
// Dati: barre giornaliere SIP rettificate (split + dividendi) da Alpaca, nessuna query al DB.
// Uso: npx tsx scripts/stock-selection-test.ts
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import { tmpdir } from "node:os";
for (const l of readFileSync(".env.local", "utf8").split(/\r?\n/)) {
  const m = l.match(/^([A-Z_]+)="?(.*?)"?$/);
  if (m) process.env[m[1]] ??= m[2];
}
const { alpacaDataFetch } = await import("../server/alpaca.js");
const { UNIVERSE_SYMBOLS } = await import("../server/universe.js");

const COST = 0.00023;
const START = "2015-06-01";
const END = "2026-12-04";
const dir = path.join(tmpdir(), "trader");
mkdirSync(dir, { recursive: true });
const cacheFile = path.join(dir, "stock_daily_2015_2026.json");

const SYMS = [...UNIVERSE_SYMBOLS, "SPY", "BIL"];
let bars: Record<string, { t: string; c: number }[]>;
if (existsSync(cacheFile)) bars = JSON.parse(readFileSync(cacheFile, "utf8"));
else {
  bars = {};
  let token: string | null = null;
  for (;;) {
    const p: string = `/v2/stocks/bars?symbols=${SYMS.join(",")}&timeframe=1Day&start=${START}&end=${END}&adjustment=all&feed=sip&limit=10000${token ? `&page_token=${encodeURIComponent(token)}` : ""}`;
    const raw: { bars?: Record<string, { t: string; c: number }[]>; next_page_token?: string | null } = await alpacaDataFetch(p);
    for (const [s, b] of Object.entries(raw.bars ?? {})) (bars[s] ??= []).push(...b.map((x) => ({ t: x.t.slice(0, 10), c: x.c })));
    token = raw.next_page_token ?? null;
    if (!token) break;
  }
  writeFileSync(cacheFile, JSON.stringify(bars));
}

// Calendario = date di SPY; prezzi allineati (forward-fill se manca un giorno)
const dates = bars.SPY.map((b) => b.t);
const px: Record<string, (number | null)[]> = {};
for (const s of SYMS) {
  const m = new Map((bars[s] ?? []).map((b) => [b.t, b.c]));
  let last: number | null = null;
  px[s] = dates.map((d) => (m.has(d) ? (last = m.get(d)!) : last));
}
const N = dates.length;
const stocks = UNIVERSE_SYMBOLS.filter((s) => (bars[s]?.length ?? 0) > 0);

const ret = (s: string, i: number, back: number): number | null => {
  const a = px[s][i - back], b = px[s][i];
  return a && b ? b / a - 1 : null;
};
const vol = (s: string, i: number, w = 63): number | null => {
  if (i < w + 1) return null;
  const r: number[] = [];
  for (let k = i - w + 1; k <= i; k++) {
    const a = px[s][k - 1], b = px[s][k];
    if (!a || !b) return null;
    r.push(b / a - 1);
  }
  const m = r.reduce((x, y) => x + y, 0) / r.length;
  return Math.sqrt(r.reduce((x, y) => x + (y - m) ** 2, 0) / r.length) * Math.sqrt(252);
};
const sma = (s: string, i: number, w: number): number | null => {
  if (i < w) return null;
  let t = 0;
  for (let k = i - w + 1; k <= i; k++) { if (!px[s][k]) return null; t += px[s][k]!; }
  return t / w;
};
const topK = (score: (s: string) => number | null, k: number, desc = true): string[] =>
  stocks.map((s) => ({ s, v: score(s) })).filter((x): x is { s: string; v: number } => x.v != null && isFinite(x.v))
    .sort((a, b) => (desc ? b.v - a.v : a.v - b.v)).slice(0, k).map((x) => x.s);
const eq = (names: string[]): Record<string, number> => Object.fromEntries(names.map((s) => [s, 1 / names.length]));

type Rule = (i: number) => Record<string, number> | null; // pesi decisi con dati fino a i (chiusura), applicati da i a i+1
const monthStart = (i: number) => i > 0 && dates[i].slice(0, 7) !== dates[i - 1].slice(0, 7);
const strategies: Record<string, { rule: Rule; every: (i: number) => boolean }> = {
  M12: { rule: (i) => eq(topK((s) => { const a = px[s][i - 252], b = px[s][i - 21]; return a && b ? b / a - 1 : null; }, 10)), every: monthStart },
  M6: { rule: (i) => eq(topK((s) => ret(s, i, 126), 10)), every: monthStart },
  MRA: { rule: (i) => eq(topK((s) => { const a = px[s][i - 252], b = px[s][i - 21], v = vol(s, i); return a && b && v ? (b / a - 1) / v : null; }, 10)), every: monthStart },
  M12F: { rule: (i) => { const m = sma("SPY", i, 200); if (m && px.SPY[i]! < m) return { BIL: 1 }; return eq(topK((s) => { const a = px[s][i - 252], b = px[s][i - 21]; return a && b ? b / a - 1 : null; }, 10)); }, every: monthStart },
  LV: { rule: (i) => eq(topK((s) => vol(s, i), 10, false)), every: monthStart },
  M12W: { rule: (i) => eq(topK((s) => { const a = px[s][i - 252], b = px[s][i - 21]; return a && b ? b / a - 1 : null; }, 10)), every: (i) => i % 5 === 0 },
  REV5: { rule: (i) => eq(topK((s) => ret(s, i, 5), 10, false)), every: (i) => i % 5 === 0 },
  EW40: { rule: () => eq(stocks), every: monthStart },
  SPY: { rule: () => ({ SPY: 1 }), every: monthStart },
};

const firstIdx = dates.findIndex((d) => d >= "2016-07-01"); // 252 sedute di storico + margine
function run(name: string): { daily: number[]; turnover: number } {
  const { rule, every } = strategies[name];
  let w: Record<string, number> = {};
  const daily: number[] = [];
  let turnover = 0;
  for (let i = firstIdx; i < N - 1; i++) {
    if (i === firstIdx || every(i)) {
      const nw = rule(i) ?? w;
      const keys = new Set([...Object.keys(w), ...Object.keys(nw)]);
      let t = 0;
      for (const k of keys) t += Math.abs((nw[k] ?? 0) - (w[k] ?? 0));
      turnover += t;
      daily.push(-t * COST);
      w = nw;
    } else daily.push(0);
    let r = 0;
    for (const [s, x] of Object.entries(w)) { const a = px[s][i], b = px[s][i + 1]; if (a && b) r += x * (b / a - 1); }
    daily[daily.length - 1] += r;
    // deriva dei pesi con i prezzi
    let tot = 0;
    const nw: Record<string, number> = {};
    for (const [s, x] of Object.entries(w)) { const a = px[s][i], b = px[s][i + 1]; nw[s] = x * (a && b ? b / a : 1); tot += nw[s]; }
    for (const s of Object.keys(nw)) nw[s] /= tot || 1;
    w = nw;
  }
  return { daily, turnover };
}

const bil = run("SPY"); void bil;
const bilDaily: number[] = [];
for (let i = firstIdx; i < N - 1; i++) { const a = px.BIL[i], b = px.BIL[i + 1]; bilDaily.push(a && b ? b / a - 1 : 0); }
const years = (N - 1 - firstIdx) / 252;
function stats(d: number[], ref?: number[]) {
  let eqv = 1, peak = 1, dd = 0;
  for (const r of d) { eqv *= 1 + r; peak = Math.max(peak, eqv); dd = Math.max(dd, 1 - eqv / peak); }
  const cagr = eqv ** (1 / (d.length / 252)) - 1;
  const ex = d.map((r, i) => r - bilDaily[i]);
  const m = ex.reduce((a, b) => a + b, 0) / ex.length;
  const sd = Math.sqrt(ex.reduce((a, b) => a + (b - m) ** 2, 0) / ex.length);
  const out: Record<string, number> = { cagr, vol: sd * Math.sqrt(252), sharpe: (m / sd) * Math.sqrt(252), dd };
  if (ref) {
    const rel = d.map((r, i) => r - ref[i]);
    const rm = rel.reduce((a, b) => a + b, 0) / rel.length;
    const rs = Math.sqrt(rel.reduce((a, b) => a + (b - rm) ** 2, 0) / rel.length);
    out.excess = rm * 252; out.ir = (rm / rs) * Math.sqrt(252); out.t = (rm / rs) * Math.sqrt(rel.length);
  }
  return out;
}
const results: Record<string, { daily: number[]; turnover: number }> = {};
for (const n of Object.keys(strategies)) results[n] = run(n);
const ew = results.EW40.daily;
const pct = (x: number) => `${(x * 100).toFixed(1)}%`.padStart(7);
const split = dates.indexOf(dates.find((d) => d >= "2022-01-01")!) - firstIdx;
console.log(`Periodo ${dates[firstIdx]} → ${dates[N - 1]} (${years.toFixed(1)} anni), ${stocks.length} titoli, costo ${COST * 100}%/lato`);
console.log("            CAGR    vol  Sharpe*    DD   vs EW40/anno   IR     t   rotaz/anno | 2016-21 vs EW | 2022-26 vs EW");
for (const n of Object.keys(strategies)) {
  const d = results[n].daily;
  const s = stats(d, n === "EW40" ? undefined : ew);
  const a = stats(d.slice(0, split), ew.slice(0, split)), b = stats(d.slice(split), ew.slice(split));
  console.log(`${n.padEnd(6)} ${pct(s.cagr)} ${pct(s.vol)} ${s.sharpe.toFixed(2).padStart(6)} ${pct(s.dd)} ${s.excess != null ? pct(s.excess) : "      —"}    ${s.ir != null ? s.ir.toFixed(2).padStart(5) : "    —"} ${s.t != null ? s.t.toFixed(1).padStart(5) : "    —"} ${(results[n].turnover / years).toFixed(1).padStart(8)}× | ${n === "EW40" ? "     —" : pct(a.excess!)} | ${n === "EW40" ? "     —" : pct(b.excess!)}`);
}
console.log("* Sharpe del rendimento in eccesso dei T-bill (BIL). Rotazione = somma delle variazioni assolute di peso.");
process.exit(0);
