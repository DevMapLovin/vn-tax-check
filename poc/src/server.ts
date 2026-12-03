// Minimal local demo server: one lookup session per request, CAPTCHA relayed to
// the user, no persistence, no logging of identifiers or CAPTCHA answers.
import http from "node:http";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
const UI_HTML = readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "ui.html"), "utf8");
import { openSession, submitLookup, closeSession, shutdown, type Session, type Portal, type DocType } from "./adapter.js";
import { registryLookup, registryShutdown, type RegistryDocType } from "./registry.js";

const PORT = Number(process.env.PORT || 3210);
const HEADLESS = process.env.HEADED !== "1";
const SESSION_TTL_MS = 3 * 60_000;
const sessions = new Map<string, Session>();

setInterval(async () => {
  const now = Date.now();
  for (const [id, s] of sessions) {
    if (now - s.createdAt > SESSION_TTL_MS) {
      sessions.delete(id);
      await closeSession(s);
      log(`session expired`);
    }
  }
}, 15_000).unref();

function log(msg: string) {
  console.log(`[${new Date().toISOString()}] ${msg}`);
}

function json(res: http.ServerResponse, code: number, body: unknown) {
  res.writeHead(code, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
}

async function readJson(req: http.IncomingMessage): Promise<any> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  const s = Buffer.concat(chunks).toString("utf8");
  return s ? JSON.parse(s) : {};
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || "/", `http://localhost:${PORT}`);
  try {
    if (req.method === "GET" && url.pathname === "/") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
      return res.end(UI_HTML);
    }
    if (req.method === "POST" && url.pathname === "/api/session") {
      const { portal } = await readJson(req);
      if (portal !== "xc" && portal !== "se") return json(res, 400, { error: "portal must be xc or se" });
      const t0 = Date.now();
      const { session, captchaPng, loadMs, loadAttempts, httpStatus, taxOffices } = await openSession(portal as Portal, { headless: HEADLESS });
      sessions.set(session.id, session);
      log(`session opened portal=${portal} http=${httpStatus} load=${loadMs}ms attempts=${loadAttempts}`);
      return json(res, 200, { sessionId: session.id, captchaPng, loadMs, loadAttempts, httpStatus, taxOffices, totalMs: Date.now() - t0 });
    }
    if (req.method === "POST" && url.pathname === "/api/lookup") {
      const body = await readJson(req);
      const s = sessions.get(String(body.sessionId));
      if (!s) return json(res, 404, { error: "session not found or expired" });
      const docNumber = String(body.docNumber ?? "").trim();
      const captcha = String(body.captcha ?? "").trim();
      const docType = (body.docType ?? "cccd") as DocType;
      const taxOffice = String(body.taxOffice ?? "");
      const dateFrom = String(body.dateFrom ?? "").trim();
      const dateTo = String(body.dateTo ?? "").trim();
      if (!captcha) return json(res, 400, { error: "captcha required" });
      const browse = body.browse === true;
      if (!docNumber && !browse) return json(res, 400, { error: "docNumber required unless browse=true" });
      const result = await submitLookup(s, { docType, docNumber, captcha, taxOffice, dateFrom, dateTo });
      // Only the outcome class and timing are logged, never the identifier or CAPTCHA.
      // Portal message text (a regex match of the portal's own wording) is logged for
      // non-success statuses; it never contains the identifier or the CAPTCHA answer.
      if (result.status === "CAPTCHA_INVALID" || result.status === "UNKNOWN") log(`portal message: ${result.message ?? "-"}`);
      log(`lookup portal=${s.portal} mode=${docNumber ? "id" : "browse"} status=${result.status} http=${result.httpStatus ?? "-"} ${result.elapsedMs}ms rows=${result.rows?.length ?? 0}`);
      if (result.status !== "CAPTCHA_INVALID") {
        sessions.delete(s.id);
        await closeSession(s);
      }
      return json(res, 200, result);
    }
    if (req.method === "POST" && url.pathname === "/api/registry") {
      const body = await readJson(req);
      const docNumber = String(body.docNumber ?? "").trim();
      const rawType = String(body.docType ?? "");
      const fullName = body.fullName ? String(body.fullName).trim() : "";
      if (!docNumber && !fullName) return json(res, 400, { error: "docNumber or fullName required" });
      const filterByType = body.filterByType === true;
      if (filterByType && !["cccd", "cancuoc", "cmnd", "passport", "eid"].includes(rawType)) return json(res, 400, { error: "bad docType" });
      const result = await registryLookup({ docType: filterByType ? (rawType as RegistryDocType) : undefined, docNumber, fullName: fullName || undefined }, { headless: HEADLESS });
      log(`registry mode=${docNumber ? (fullName ? "number+name" : "number") : "name"} status=${result.status} http=${result.httpStatus ?? "-"} ${result.elapsedMs}ms rows=${result.rows?.length ?? 0}`);
      return json(res, 200, result);
    }
    if (req.method === "POST" && url.pathname === "/api/close") {
      const { sessionId } = await readJson(req);
      const s = sessions.get(String(sessionId));
      if (s) { sessions.delete(s.id); await closeSession(s); }
      return json(res, 200, { ok: true });
    }
    json(res, 404, { error: "not found" });
  } catch (e: any) {
    log(`error status=${e?.status ?? "-"}: ${String(e?.message ?? e).slice(0, 200)}`);
    json(res, 500, { error: String(e?.message ?? e), status: e?.status });
  }
});

server.listen(PORT, "127.0.0.1", () => log(`PoC UI at http://localhost:${PORT}  (headless=${HEADLESS})`));
process.on("SIGINT", async () => { await shutdown(); await registryShutdown(); process.exit(0); });

