-- Schema per lo stato reale dei laboratori e lo storico sedute.
-- Applicato manualmente con `node scripts/migrate.mjs` (vedi README).

CREATE TABLE IF NOT EXISTS lab_positions (
  id SERIAL PRIMARY KEY,
  strategy_id TEXT NOT NULL,
  symbol TEXT NOT NULL,
  side TEXT NOT NULL,
  qty NUMERIC NOT NULL,
  entry_price NUMERIC NOT NULL,
  entry_time TIMESTAMPTZ NOT NULL DEFAULT now(),
  exit_price NUMERIC,
  exit_time TIMESTAMPTZ,
  realized_pnl NUMERIC,
  status TEXT NOT NULL DEFAULT 'open',
  -- Collega le due gambe di una coppia (solo strategy_id = 'pairs'); NULL per le altre strategie.
  pair_key TEXT,
  -- Stop/target dell'ORB, sulla riga e non in una cache per data: una posizione che
  -- sopravvive oltre la giornata in cui è stata aperta non deve mai perderli.
  stop_price NUMERIC,
  target_price NUMERIC,
  -- Perché è stata chiusa: 'stop' | 'target' | 'stop_loss' | 'max_hold' | 'exit_target' | 'eod'
  -- (valori esatti per strategia in server/{orb,vwapReversion,pairsTrading}.ts#ExitDecision;
  -- 'eod' per le chiusure della rete di sicurezza generica/coppie, che non hanno un reason
  -- proprio). NULL per le posizioni ancora aperte. Diagnostica: senza questo, "3 chiuse,
  -- P&L -161" non dice se erano 3 stop o 3 target — non si distingue un filtro d'ingresso
  -- troppo permissivo (tanti stop) da normale rumore.
  exit_reason TEXT
);

ALTER TABLE lab_positions ADD COLUMN IF NOT EXISTS pair_key TEXT;
ALTER TABLE lab_positions ADD COLUMN IF NOT EXISTS stop_price NUMERIC;
ALTER TABLE lab_positions ADD COLUMN IF NOT EXISTS target_price NUMERIC;
ALTER TABLE lab_positions ADD COLUMN IF NOT EXISTS exit_reason TEXT;

CREATE INDEX IF NOT EXISTS lab_positions_strategy_status_idx ON lab_positions (strategy_id, status);
CREATE INDEX IF NOT EXISTS lab_positions_pair_key_idx ON lab_positions (pair_key) WHERE pair_key IS NOT NULL;

-- Stato di lavoro intraday per strategia (range di apertura, VWAP accumulato, coppie selezionate, ecc.).
CREATE TABLE IF NOT EXISTS lab_state (
  strategy_id TEXT NOT NULL,
  trading_date DATE NOT NULL,
  key TEXT NOT NULL,
  value JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (strategy_id, trading_date, key)
);

-- Storico sedute reale (sostituisce i dati finti SESSIONS in mockData.ts). Una riga per
-- giorno, scritta una sola volta a fine giornata da api/cron/eod-close.ts. Dal 25/9/2026
-- (server/strategyAllocation.ts, niente più un'unica proposta esclusiva): strategy_id è
-- l'elenco delle strategie ammesse al capitale reale quel giorno, unite da "+" (es.
-- "pairs+vwap_reversion"); net/trades sono la somma dei risultati LAB di quelle stesse
-- strategie quel giorno (non l'esito degli ordini reali piazzati — quello è in
-- real_positions/getRealizedPnl). costs è sempre 0: le strategie non modellano commissioni
-- separate dal realized_pnl (limite noto, non ancora affrontato).
CREATE TABLE IF NOT EXISTS sessions (
  trading_date DATE PRIMARY KEY,
  strategy_id TEXT NOT NULL,
  net NUMERIC NOT NULL,
  deviation_pct NUMERIC NOT NULL,
  trades INTEGER NOT NULL,
  costs NUMERIC NOT NULL,
  -- Quando l'utente ha cliccato "Conferma e attiva" quel mattino (da debrief_confirmations),
  -- NULL se non confermato esplicitamente quel giorno.
  confirmed_at TIMESTAMPTZ
);

ALTER TABLE sessions ADD COLUMN IF NOT EXISTS confirmed_at TIMESTAMPTZ;

-- Conferma del debriefing del mattino, scritta da POST /api/debrief quando l'utente clicca
-- "Conferma e attiva". Tabella separata (non una colonna diretta su sessions) perché la
-- conferma arriva al mattino, mentre la riga di sessions per quel giorno viene scritta solo
-- a fine giornata da eod-close.ts — a quel punto legge da qui per riportare confirmed_at.
CREATE TABLE IF NOT EXISTS debrief_confirmations (
  trading_date DATE PRIMARY KEY,
  confirmed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Log di ogni invocazione del tick, per verificare che lo scheduler GitHub Actions funzioni davvero.
CREATE TABLE IF NOT EXISTS tick_log (
  id SERIAL PRIMARY KEY,
  ran_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  market_open BOOLEAN NOT NULL,
  note TEXT
);

-- Barre giornaliere persistite (storico multi-giorno), per non dipendere solo dalla cache
-- effimera in lab_state e per avere dati disponibili ad analisi future (es. attribuzione
-- di performance). Scritte da api/cron/tick.ts quando già scarica barre giornaliere da
-- Alpaca per ATR/pairs trading, e dallo script una tantum scripts/backfill-daily-bars.mjs
-- per lo storico precedente al primo giorno di raccolta live.
CREATE TABLE IF NOT EXISTS daily_bars (
  symbol TEXT NOT NULL,
  trading_date DATE NOT NULL,
  open NUMERIC NOT NULL,
  high NUMERIC NOT NULL,
  low NUMERIC NOT NULL,
  close NUMERIC NOT NULL,
  volume NUMERIC NOT NULL,
  PRIMARY KEY (symbol, trading_date)
);

-- Barre a 5 minuti della sessione regolare, persistite tick dopo tick da api/cron/tick.ts
-- (le stesse barre già scaricate da Alpaca per VWAP/RSI/range di apertura, oggi scartate
-- dopo l'uso). Servono a ricostruire in seguito "cosa vedeva la strategia in quel momento".
CREATE TABLE IF NOT EXISTS session_bars (
  symbol TEXT NOT NULL,
  bar_time TIMESTAMPTZ NOT NULL,
  open NUMERIC NOT NULL,
  high NUMERIC NOT NULL,
  low NUMERIC NOT NULL,
  close NUMERIC NOT NULL,
  volume NUMERIC NOT NULL,
  vwap NUMERIC NOT NULL,
  PRIMARY KEY (symbol, bar_time)
);

-- Z-score intraday di ogni coppia candidata del giorno (non solo quelle che superano
-- ENTRY_Z), scritto ad ogni tick da api/cron/tick.ts. Diagnostica per pairs trading: senza
-- questo, un giorno senza nuovi ingressi non dice se le coppie sfioravano la soglia di 2,0
-- senza mai superarla, o se erano semplicemente poco correlate in pratica — due problemi
-- diversi con rimedi diversi (soglia troppo alta vs selezione delle coppie da rivedere).
CREATE TABLE IF NOT EXISTS pairs_zscore_log (
  id SERIAL PRIMARY KEY,
  trading_date DATE NOT NULL,
  pair_key TEXT NOT NULL,
  symbol_a TEXT NOT NULL,
  symbol_b TEXT NOT NULL,
  z NUMERIC NOT NULL,
  ts TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS pairs_zscore_log_date_pair_idx ON pairs_zscore_log (trading_date, pair_key);

-- Posizioni REALMENTE eseguite sul conto Alpaca (a differenza di lab_positions, che è
-- sempre simulazione interna). Specchio di lab_positions con in più broker_order_id/
-- broker_exit_order_id (tracciabilità dell'ordine Alpaca) e conviction (il punteggio usato
-- dal sizing per convinzione, server/realSizing.ts, per poter analizzare in futuro se ha
-- davvero aiutato — raccolto da subito, non c'è stata una fase di validazione separata).
-- strategy_id persiste con la posizione anche se il debriefing di un giorno successivo
-- sceglie un'altra strategia (stessa logica di lab_positions: una posizione esce sempre
-- con le regole della strategia che l'ha aperta).
CREATE TABLE IF NOT EXISTS real_positions (
  id SERIAL PRIMARY KEY,
  strategy_id TEXT NOT NULL,
  symbol TEXT NOT NULL,
  side TEXT NOT NULL,
  qty NUMERIC NOT NULL,
  entry_price NUMERIC NOT NULL,
  entry_time TIMESTAMPTZ NOT NULL DEFAULT now(),
  exit_price NUMERIC,
  exit_time TIMESTAMPTZ,
  realized_pnl NUMERIC,
  status TEXT NOT NULL DEFAULT 'open',
  pair_key TEXT,
  stop_price NUMERIC,
  target_price NUMERIC,
  exit_reason TEXT,
  conviction NUMERIC,
  broker_order_id TEXT,
  broker_exit_order_id TEXT
);

CREATE INDEX IF NOT EXISTS real_positions_strategy_status_idx ON real_positions (strategy_id, status);
CREATE INDEX IF NOT EXISTS real_positions_pair_key_idx ON real_positions (pair_key) WHERE pair_key IS NOT NULL;

-- Lock a riga singola per evitare esecuzioni ravvicinate di runRealEodClose (server/realEod.ts).
-- Trovato l'1/10/2026: il 30/9 due chiamate a pochi secondi di distanza (probabilmente due tick
-- consecutivi entro la finestra nearClose di 20 minuti, in corsa sulla vista non ancora
-- aggiornata delle posizioni Alpaca) hanno chiuso due volte la stessa posizione BA — 40 azioni
-- vendute nella prima chiusura, altre 32 nella seconda prima che la prima si riflettesse,
-- lasciando un corto da 32 azioni mai registrato in real_positions. UPDATE atomica con
-- condizione sul tempo trascorso: la seconda chiamata ravvicinata non trova righe da
-- aggiornare e si ferma, senza una finestra di corsa (TOCTOU) tra controllo e scrittura.
CREATE TABLE IF NOT EXISTS eod_close_lock (
  id BOOLEAN PRIMARY KEY DEFAULT true CHECK (id),
  last_run_at TIMESTAMPTZ
);
INSERT INTO eod_close_lock (id, last_run_at) VALUES (true, NULL) ON CONFLICT (id) DO NOTHING;

-- Segnali che una strategia ha visto e il conto reale NON ha eseguito, col motivo (13/10/2026).
-- Una riga per (giorno, strategia, soggetto, motivo), deduplicata: un segnale bloccato per ore non
-- produce una riga a tick. Scritta da server/skippedSignals.ts, best-effort, dal tick reale. Serve
-- a spiegare gli scostamenti reale-vs-lab senza ricostruirli a mano giorni dopo.
CREATE TABLE IF NOT EXISTS skipped_signals (
  trading_date DATE NOT NULL,
  strategy_id TEXT NOT NULL,
  subject TEXT NOT NULL,
  reason TEXT NOT NULL,
  detail TEXT,
  signal NUMERIC,
  first_seen TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen TIMESTAMPTZ NOT NULL DEFAULT now(),
  ticks INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (trading_date, strategy_id, subject, reason)
);

-- Un trade (o una coppia) chiuso, con i dati derivati che servono per analizzarlo: escursione
-- massima contraria e favorevole, segnale a ingresso e uscita, durata, confronto col gemello
-- nell'altra sorgente (reale e lab) e causa dello scarto. Calcolata a fine seduta da
-- server/dailyReview.ts a partire da session_bars, pairs_zscore_log, lab_positions e
-- real_positions (nessuna nuova raccolta). Idempotente: la chiave naturale evita duplicati.
CREATE TABLE IF NOT EXISTS trade_review (
  id SERIAL PRIMARY KEY,
  trading_date DATE NOT NULL,
  source TEXT NOT NULL,
  strategy_id TEXT NOT NULL,
  subject TEXT NOT NULL,
  side TEXT NOT NULL,
  entry_time TIMESTAMPTZ NOT NULL,
  exit_time TIMESTAMPTZ NOT NULL,
  hold_minutes INTEGER NOT NULL,
  notional NUMERIC NOT NULL,
  gross_pnl NUMERIC NOT NULL,
  cost_est NUMERIC NOT NULL,
  net_pnl NUMERIC NOT NULL,
  exit_reason TEXT,
  mae NUMERIC,
  mfe NUMERIC,
  entry_signal NUMERIC,
  exit_signal NUMERIC,
  conviction NUMERIC,
  twin_pnl NUMERIC,
  return_gap_pct NUMERIC,
  entry_slip_pct NUMERIC,
  exit_slip_pct NUMERIC,
  gap_cause TEXT,
  UNIQUE (source, strategy_id, subject, entry_time)
);

CREATE INDEX IF NOT EXISTS trade_review_date_idx ON trade_review (trading_date);

-- Interruttore manuale degli ingressi sul conto reale (dal 7/12/2026). Sostituisce come gate la
-- conferma giornaliera del debriefing (debrief_confirmations resta solo come storico): dal 10/11
-- al 7/12/2026 nessuno ha confermato e runRealExecution saltava per intero, uscite comprese.
-- Ora le uscite girano SEMPRE; questo interruttore, se acceso, blocca solo i nuovi ingressi
-- (pairs) e il ribilanciamento del portafoglio ETF reale. Una sola riga (id = 1).
CREATE TABLE IF NOT EXISTS real_trading_control (
  id SMALLINT PRIMARY KEY CHECK (id = 1),
  entries_suspended BOOLEAN NOT NULL DEFAULT false,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO real_trading_control (id, entries_suspended) VALUES (1, false) ON CONFLICT (id) DO NOTHING;

-- Lock generico a tempo per lavori che non devono girare due volte in parallelo (dal 7/12/2026,
-- primo utente: il ribilanciamento ETF reale di server/realCore.ts). INSERT ... ON CONFLICT DO
-- UPDATE con condizione sul tempo è atomico: la seconda chiamata ravvicinata non ottiene righe.
CREATE TABLE IF NOT EXISTS job_locks (
  name TEXT PRIMARY KEY,
  locked_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Archivio del ripristino del 7/12/2026: lo storico di lab, conto reale, sedute e revisioni è stato
-- spostato qui (copia esatta + archived_at) per far ripartire la app da zero senza perdere le prove.
-- Lo legge solo il controllo di ammissione al capitale reale (server/strategyAllocation.ts: storico
-- minimo e drawdown restano proprietà della strategia, non della app). Ripristino: INSERT ... SELECT.
CREATE TABLE IF NOT EXISTS lab_positions_archive (LIKE lab_positions);
ALTER TABLE lab_positions_archive ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ;
CREATE TABLE IF NOT EXISTS real_positions_archive (LIKE real_positions);
ALTER TABLE real_positions_archive ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ;
CREATE TABLE IF NOT EXISTS sessions_archive (LIKE sessions);
ALTER TABLE sessions_archive ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ;
CREATE TABLE IF NOT EXISTS debrief_confirmations_archive (LIKE debrief_confirmations);
ALTER TABLE debrief_confirmations_archive ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ;
CREATE TABLE IF NOT EXISTS trade_review_archive (LIKE trade_review);
ALTER TABLE trade_review_archive ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ;
CREATE TABLE IF NOT EXISTS skipped_signals_archive (LIKE skipped_signals);
ALTER TABLE skipped_signals_archive ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ;
CREATE TABLE IF NOT EXISTS lab_state_archive (LIKE lab_state);
ALTER TABLE lab_state_archive ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ;
