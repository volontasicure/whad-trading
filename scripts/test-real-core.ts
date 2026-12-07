// Collaudo della logica pura del portafoglio ETF reale (server/realCore.ts) e dell'esenzione EOD (server/realEod.ts).
// Nessun I/O. Uso: npx tsx scripts/test-real-core.ts
import { applyGrossCap, combineCoreWeights, isRealCoreDue, planCoreOrders, type RealCoreState } from "../server/realCore.js";
import { decideRealEodCloses } from "../server/realEod.js";
import { CORE_PARAMS, type TargetPlan } from "../server/trendEtf.js";

let failed = 0;
function check(name: string, cond: boolean, extra = ""): void {
  console.log(`${cond ? "OK " : "ERR"} ${name}${extra ? ` — ${extra}` : ""}`);
  if (!cond) failed++;
}
const near = (a: number, b: number, eps = 1e-9) => Math.abs(a - b) < eps;
const plan = (w: Record<string, number>): TargetPlan => ({ weights: w, signals: {}, portfolioVol: 0, gross: 0 });

// 1. Pesi combinati 50/50, BIL compreso
const w = combineCoreWeights(plan({ SPY: 0.6, BIL: 0.4 }), plan({ SPY: 0.2, QQQ: 0.2, BIL: 0.6 }));
check("combina 50/50", near(w.SPY, 0.4) && near(w.QQQ, 0.1) && near(w.BIL, 0.5));
check("somma pesi = 1", near(Object.values(w).reduce((a, b) => a + b, 0), 1));

// 2. Tetto lordo: entro il tetto non cambia nulla
const same = applyGrossCap(w, 100_000, 50_000, 1.8);
check("tetto non attivo", near(same.BIL, 0.5) && near(same.SPY, 0.4));
// oltre il tetto: si taglia prima BIL
const cut = applyGrossCap(w, 100_000, 120_000, 1.8); // spazio 0,6: eccesso 0,4 tutto da BIL
check("taglia prima BIL", near(cut.BIL, 0.1) && near(cut.SPY, 0.4) && near(cut.QQQ, 0.1), JSON.stringify(cut));
// BIL non basta: si scalano gli ETF di rischio
const cut2 = applyGrossCap(w, 100_000, 155_000, 1.8); // spazio 0,25: BIL a 0, rischio 0,5 → 0,25
check("poi scala il rischio", near(cut2.BIL, 0) && near(cut2.SPY + cut2.QQQ, 0.25) && near(cut2.SPY / cut2.QQQ, 4), JSON.stringify(cut2));
const cut3 = applyGrossCap(w, 100_000, 250_000, 1.8);
check("nessuno spazio: tutto a zero", Object.values(cut3).every((x) => near(x, 0)));

// 3. Ordini: banda, vendite prima, quantità intere
const prices = { SPY: 500, QQQ: 400, BIL: 90 };
const orders = planCoreOrders({ SPY: 0.4, QQQ: 0.1, BIL: 0.5 }, 100_000, prices, { SPY: 75, IWM: 10 });
const bySym = Object.fromEntries(orders.map((o) => [o.symbol, o]));
check("SPY entro banda non si tocca", !bySym.SPY, "target 80 vs 75");
check("QQQ comprato", bySym.QQQ?.delta === 25);
check("BIL comprato", bySym.BIL?.delta === 555);
check("IWM senza prezzo ignorato", !bySym.IWM);
const orders2 = planCoreOrders({ SPY: 0.1, BIL: 0.9 }, 100_000, prices, { SPY: 80, QQQ: 30 });
check("vendite prima degli acquisti", orders2[0].delta < 0 && orders2[orders2.length - 1].delta > 0, orders2.map((o) => `${o.symbol}${o.delta}`).join(" "));
check("QQQ senza peso venduto tutto", orders2.find((o) => o.symbol === "QQQ")?.target === 0);

// 4. Dovuto
const st = (o: Partial<RealCoreState>): RealCoreState => ({ month: "2026-12", version: CORE_PARAMS.version, date: "2026-12-07", at: "", complete: true, errorTicks: 0, equity: 0, otherGross: 0, weights: {}, orders: [], ...o });
check("dovuto senza stato", isRealCoreDue(null, "2026-12-07"));
check("non dovuto se completo nel mese", !isRealCoreDue(st({}), "2026-12-08"));
check("dovuto al mese nuovo", isRealCoreDue(st({}), "2027-01-04"));
check("dovuto se incompleto", isRealCoreDue(st({ complete: false }), "2026-12-08"));
check("non più dovuto dopo troppi errori", !isRealCoreDue(st({ complete: false, errorTicks: 3 }), "2026-12-08"));
check("dovuto se cambia la versione", isRealCoreDue(st({ version: "vecchia" }), "2026-12-08"));

// 5. EOD: righe "core" ed ETF mai chiusi; le singole sì
const pos = (symbol: string, upl: number) => ({ symbol, unrealized_pl: String(upl), current_price: "1" });
const plans = decideRealEodCloses(
  [pos("SPY", 500), pos("BIL", 10), pos("GLD", 50), pos("AAPL", -20)],
  [
    { id: 1, symbol: "SPY", pair_key: null, side: "LONG", qty: 10, entry_price: 1, strategy_id: "core" },
    { id: 2, symbol: "BIL", pair_key: null, side: "LONG", qty: 10, entry_price: 1, strategy_id: "core" },
    { id: 3, symbol: "AAPL", pair_key: null, side: "LONG", qty: 10, entry_price: 1, strategy_id: "vwap_reversion" },
  ]
);
check("EOD non tocca core", !plans.some((p) => p.position.symbol === "SPY" || p.position.symbol === "BIL"));
check("EOD non chiude un ETF senza righe in utile", !plans.some((p) => p.position.symbol === "GLD"));
check("EOD chiude ancora le singole", plans.some((p) => p.position.symbol === "AAPL"));

console.log(failed === 0 ? "\nTutti i casi superati" : `\n${failed} casi FALLITI`);
process.exit(failed === 0 ? 0 : 1);
