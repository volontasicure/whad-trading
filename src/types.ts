/**
 * Stato di una fonte dati, per i badge nella UI: "loading" primo fetch in corso, "live" dati ricevuti,
 * "mock" fetch riuscito ma nessun dato ancora, "offline" fetch fallito (endpoint irraggiungibile).
 */
export type DataStatus = "loading" | "live" | "mock" | "offline";
