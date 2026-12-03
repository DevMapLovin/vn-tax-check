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
const HOST = process.env.HOST || "127.0.0.1";
const HEADLESS = process.env.HEADED !== "1";
const TRUST_PROXY = process.env.TRUST_PROXY === "1"; // set behind a reverse proxy / PaaS router
const MAX_SESSIONS_PER_IP = Number(process.env.MAX_SESSIONS_PER_IP || 3);
const MAX_LOOKUPS_PER_IP_PER_HOUR = Number(process.env.MAX_LOOKUPS_PER_IP_PER_HOUR || 30);
const MAX_OPEN_SESSIONS = Number(process.env.MAX_OPEN_SESSIONS || 20);

// Per-IP abuse limits. In-memory, per process: enough for one worker; a multi-worker
// deployment needs a shared store. IPs are kept only as counters, never logged.
const ipLookups = new Map<string, number[]>();
function clientIp(req: http.IncomingMessage): string {
  const xf = TRUST_PROXY ? String(req.headers["x-forwarded-for"] || "").split(",")[0].trim() : "";
  return xf || req.socket.remoteAddress || "unknown";
}
function lookupsInLastHour(ip: string): number {
  const now = Date.now();
  const arr = (ipLookups.get(ip) || []).filter((t) => now - t < 3_600_000);
  ipLookups.set(ip, arr);
  return arr.length;
}
function recordLookup(ip: string) { (ipLookups.get(ip) || (ipLookups.set(ip, []), ipLookups.get(ip)!)).push(Date.now()); }
function sessionsForIp(ip: string): number { let n = 0; for (const s of sessions.values()) if ((s as any).ip === ip) n++; return n; }
setInterval(() => { const now = Date.now(); for (const [ip, arr] of ipLookups) { const a = arr.filter((t) => now - t < 3_600_000); if (a.length) ipLookups.set(ip, a); else ipLookups.delete(ip); } }, 300_000).unref();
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
  res.writeHead(code, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...SEC });
  res.end(JSON.stringify(body));
}

async function readJson(req: http.IncomingMessage): Promise<any> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  const s = Buffer.concat(chunks).toString("utf8");
  return s ? JSON.parse(s) : {};
}

const SEC = {
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "referrer-policy": "no-referrer",
  "content-security-policy": "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; form-action 'self'",
};

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || "/", `http://localhost:${PORT}`);
  const ip = clientIp(req);
  try {
    if (req.method === "GET" && url.pathname === "/") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", ...SEC });
      return res.end(UI_HTML);
    }
    if (req.method === "GET" && url.pathname === "/healthz") {
      return json(res, 200, { ok: true, openSessions: sessions.size });
    }
    if (req.method === "POST" && (url.pathname === "/api/session" || url.pathname === "/api/registry")) {
      if (sessions.size >= MAX_OPEN_SESSIONS) return json(res, 503, { error: "Hệ thống đang bận, vui lòng thử lại sau ít phút.", status: "SOURCE_UNAVAILABLE" });
      if (lookupsInLastHour(ip) >= MAX_LOOKUPS_PER_IP_PER_HOUR) return json(res, 429, { error: "Bạn đã tra cứu quá nhiều lần trong một giờ. Vui lòng thử lại sau.", status: "ACCESS_RESTRICTED" });
      if (url.pathname === "/api/session" && sessionsForIp(ip) >= MAX_SESSIONS_PER_IP) return json(res, 429, { error: "Bạn đang có quá nhiều phiên tra cứu mở. Hãy hoàn tất hoặc đợi phiên hết hạn.", status: "ACCESS_RESTRICTED" });
    }
    if (req.method === "POST" && url.pathname === "/api/session") {
      const { portal } = await readJson(req);
      if (portal !== "xc" && portal !== "se") return json(res, 400, { error: "portal must be xc or se" });
      const t0 = Date.now();
      const { session, captchaPng, loadMs, loadAttempts, httpStatus, taxOffices } = await openSession(portal as Portal, { headless: HEADLESS });
      (session as any).ip = ip;
      sessions.set(session.id, session);
      recordLookup(ip);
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
      recordLookup(ip);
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

server.listen(PORT, HOST, () => log(`UI at http://${HOST}:${PORT}  (headless=${HEADLESS}, trustProxy=${TRUST_PROXY})`));
process.on("SIGTERM", async () => { await shutdown(); await registryShutdown(); process.exit(0); });
process.on("SIGINT", async () => { await shutdown(); await registryShutdown(); process.exit(0); });

