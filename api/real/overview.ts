import type { VercelRequest, VercelResponse } from "@vercel/node";
import { loadRealOverview } from "../../server/realOverview.js";

/** Fotografia del conto reale per la UI: conto, ETF, coppie, operazioni chiuse, curva dell'equity, interruttore (server/realOverview.ts). */
export default async function handler(_req: VercelRequest, res: VercelResponse) {
  try {
    res.setHeader("Cache-Control", "no-store");
    res.status(200).json(await loadRealOverview());
  } catch (err) {
    res.status(502).json({ error: (err as Error).message });
  }
}
