// Ripristino dei risultati della app (7/12/2026, su richiesta di Nicola): sposta lo storico nelle tabelle *_archive
// (copia esatta + archived_at, db/schema.sql) e lo toglie dalle tabelle che la app mostra, così lab, debriefing,
// storico e P&L per periodo ripartono da zero. Tutto in UNA transazione.
//
// Cosa si azzera:
//   lab_positions           TUTTE le righe (i lab ripartono vuoti da 100k; gli ETF dei lab D/E si ricomprano al tick
//                           dopo, il pairs entra quando c'è segnale)
//   real_positions          solo le righe CHIUSE (le aperte sono posizioni vere sul broker e restano)
//   sessions, debrief_confirmations, trade_review, skipped_signals   tutto
//   lab_state               solo lo stato dei lab ETF (trend, rotation), la partenza del portafoglio proposto (core),
//                           la revisione serale (review) e il controllo di coerenza (monitor)
// Cosa resta: posizioni reali aperte, stato del portafoglio ETF reale (real_core), cache intraday, barre, tick_log,
// z-score, interruttore, lock. Il conto Alpaca non si tocca.
//
// Uso: npx tsx scripts/reset-results.ts            (a secco: conta soltanto)
//      npx tsx scripts/reset-results.ts --apply    (esegue; da lanciare a mercato chiuso)
import { readFileSync } from "node:fs";
for (const l of readFileSync(".env.local", "utf8").split(/\r?\n/)) {
  const m = l.match(/^([A-Z_]+)="?(.*?)"?$/);
  if (m) process.env[m[1]] ??= m[2];
}
const { db } = await import("../server/db.js");
const apply = process.argv.includes("--apply");
const LAB_STATE_IDS = ["trend", "rotation", "core", "review", "monitor"];

const q = (text: string, params: unknown[] = []) => db().query(text, params) as unknown as Promise<Record<string, unknown>[]>;
const count = async (text: string, params: unknown[] = []) => Number((await q(text, params))[0].n);

const plan = [
  { table: "lab_positions", where: "TRUE", params: [] as unknown[] },
  { table: "real_positions", where: "status = 'closed'", params: [] },
  { table: "sessions", where: "TRUE", params: [] },
  { table: "debrief_confirmations", where: "TRUE", params: [] },
  { table: "trade_review", where: "TRUE", params: [] },
  { table: "skipped_signals", where: "TRUE", params: [] },
  { table: "lab_state", where: "strategy_id = ANY($1::text[])", params: [LAB_STATE_IDS] },
];

const clock = await (await fetch("https://paper-api.alpaca.markets/v2/clock", { headers: { "APCA-API-KEY-ID": process.env.ALPACA_API_KEY_ID!, "APCA-API-SECRET-KEY": process.env.ALPACA_API_SECRET_KEY! } })).json();
console.log(`Mercato ${clock.is_open ? "APERTO" : "chiuso"} (${clock.timestamp?.slice(0, 19)})`);
for (const p of plan) {
  const n = await count(`SELECT count(*) AS n FROM ${p.table} WHERE ${p.where}`, p.params);
  const already = await count(`SELECT count(*) AS n FROM ${p.table}_archive`);
  console.log(`${p.table.padEnd(22)} da archiviare ${String(n).padStart(6)}   (già in archivio: ${already})`);
}
const openReal = await count(`SELECT count(*) AS n FROM real_positions WHERE status = 'open'`);
console.log(`real_positions aperte che RESTANO: ${openReal}`);

if (!apply) {
  console.log("\nA secco: nessuna modifica. Rilanciare con --apply a mercato chiuso.");
  process.exit(0);
}
if (clock.is_open) {
  console.log("\nMercato aperto: non eseguo (i tick scrivono in queste tabelle). Rilanciare dopo la chiusura.");
  process.exit(1);
}

await db().transaction((tx) =>
  plan.flatMap((p) => [
    tx.query(`INSERT INTO ${p.table}_archive SELECT *, now() FROM ${p.table} WHERE ${p.where}`, p.params),
    tx.query(`DELETE FROM ${p.table} WHERE ${p.where}`, p.params),
  ])
);
console.log("\nEseguito. Dopo:");
for (const p of plan) {
  const n = await count(`SELECT count(*) AS n FROM ${p.table} WHERE ${p.where}`, p.params);
  const arch = await count(`SELECT count(*) AS n FROM ${p.table}_archive`);
  console.log(`${p.table.padEnd(22)} rimaste ${String(n).padStart(5)}   in archivio ${arch}`);
}
console.log(`real_positions aperte: ${await count(`SELECT count(*) AS n FROM real_positions WHERE status = 'open'`)}`);
process.exit(0);
