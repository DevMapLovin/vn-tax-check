import type { VercelRequest, VercelResponse } from "@vercel/node";
import { openStatelessSession } from "../src/stateless.js";
import { json, readBody, log } from "./_common.js";

export const config = { maxDuration: 120 };

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== "POST") return json(res, 405, { error: "POST only" });
  const { portal } = readBody(req);
  if (portal !== "xc" && portal !== "se") return json(res, 400, { error: "portal must be xc or se" });
  try {
    const r = await openStatelessSession(portal);
    log(`session opened portal=${portal} http=${r.httpStatus} load=${r.loadMs}ms attempts=${r.loadAttempts}`);
    // The client keeps the token as its "sessionId"; the server keeps nothing.
    return json(res, 200, { sessionId: r.token, captchaPng: r.captchaPng, loadMs: r.loadMs, loadAttempts: r.loadAttempts, httpStatus: r.httpStatus });
  } catch (e: any) {
    log(`session error status=${e?.status ?? "-"}: ${String(e?.message ?? e).slice(0, 200)}`);
    return json(res, 502, { error: String(e?.message ?? e).slice(0, 200), status: e?.status ?? "SOURCE_UNAVAILABLE" });
  }
}
