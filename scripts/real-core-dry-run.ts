// Prova a secco del portafoglio ETF reale (server/realCore.ts) con dati veri: pesi, tetto lordo e ordini che
// partirebbero oggi, SENZA inviare ordini e senza scrivere nel DB. Uso: npx tsx scripts/real-core-dry-run.ts
import { readFileSync } from "node:fs";
for (const l of readFileSync(".env.local", "utf8").split(/\r?\n/)) {
  const m = l.match(/^([A-Z_]+)="?(.*?)"?$/);
  if (m) process.env[m[1]] ??= m[2];
}
const { alpacaFetch } = await import("../server/alpaca.js");
const { fetchCloses, fetchPrices } = await import("../server/trendRunner.js");
const { applyGrossCap, combineCoreWeights, planCoreOrders, MAX_TOTAL_GROSS } = await import("../server/realCore.js");
const { ALL_SYMBOLS, computeRotationWeights, computeTargetWeights } = await import("../server/trendEtf.js");

const today = new Date().toISOString().slice(0, 10);
const [closes, prices, account, positions] = await Promise.all([
  fetchCloses(today),
  fetchPrices(),
  alpacaFetch<{ equity: string }>("/v2/account"),
  alpacaFetch<{ symbol: string; qty: string; market_value: string }[]>("/v2/positions"),
]);
const etf = new Set(ALL_SYMBOLS);
const held: Record<string, number> = {};
let otherGross = 0;
for (const p of positions) {
  if (etf.has(p.symbol)) held[p.symbol] = Number(p.qty);
  else otherGross += Math.abs(Number(p.market_value));
}
const equity = Number(account.equity);
const trend = computeTargetWeights(closes);
const rotation = computeRotationWeights(closes);
const raw = combineCoreWeights(trend, rotation);
const capped = applyGrossCap(raw, equity, otherGross);
console.log(`equity ${equity.toFixed(0)} | lordo pairs ${otherGross.toFixed(0)} (${((otherGross / equity) * 100).toFixed(0)}%) | tetto ${MAX_TOTAL_GROSS * 100}%`);
console.log("ETF      trend  rotaz  core   dopo tetto  prezzo");
for (const s of ALL_SYMBOLS) {
  const t = trend.weights[s] ?? 0, r = rotation.weights[s] ?? 0;
  if (t + r === 0) continue;
  console.log(`${s.padEnd(6)} ${(t * 100).toFixed(1).padStart(6)} ${(r * 100).toFixed(1).padStart(6)} ${(raw[s] * 100).toFixed(1).padStart(6)} ${(capped[s] * 100).toFixed(1).padStart(10)}  ${prices[s]?.toFixed(2)}`);
}
const risk = ALL_SYMBOLS.filter((s) => s !== "BIL").reduce((a, s) => a + capped[s], 0);
console.log(`rischio ${(risk * 100).toFixed(1)}% · BIL ${(capped.BIL * 100).toFixed(1)}% · lordo totale dopo ${(((risk + capped.BIL) * equity + otherGross) / equity * 100).toFixed(0)}%`);
const orders = planCoreOrders(capped, equity, prices, held);
console.log(`\nOrdini (${orders.length}):`);
let notional = 0;
for (const o of orders) {
  notional += Math.abs(o.delta) * o.price;
  console.log(`  ${o.delta > 0 ? "BUY " : "SELL"} ${String(Math.abs(o.delta)).padStart(5)} ${o.symbol.padEnd(5)} ≈ ${(Math.abs(o.delta) * o.price).toFixed(0)}$  (${o.current} → ${o.target})`);
}
console.log(`nozionale ${notional.toFixed(0)}$, costo stimato a 0,023%: ${(notional * 0.00023).toFixed(0)}$`);
process.exit(0);
