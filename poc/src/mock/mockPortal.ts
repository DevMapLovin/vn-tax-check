// Local stand-in for the tax portal's exit-suspension lookup pages (nt/xc, nt/se).
// Only what the Playwright adapter touches is imitated: the form, its ids, the CAPTCHA
// image, the WebSphere-style POST target, the result table / "no result" / "wrong
// CAPTCHA" wording, and the two cookies. All data is fake. Never points at the real portal.
//
// Control surface (never present on the real portal):
//   GET  /__mock/answer?id=<captchaId>   -> plain-text CAPTCHA answer (first 5 chars of the id)
//   POST /__mock/mode                    -> JSON {latencyMs?, failRate?, mode?, scope?}
//   GET  /__mock/mode                    -> current fault settings
import http from "node:http";
import { randomUUID, randomBytes } from "node:crypto";
import zlib from "node:zlib";
import path from "node:path";
import { fileURLToPath } from "node:url";

export type MockMode = "ok" | "429" | "403" | "500" | "503" | "block" | "malformed" | "timeout";
/** Which portal requests the fault applies to: every /wps request, only page GETs (session open), or only the search POST. */
export type MockScope = "all" | "open" | "submit";

export interface MockSettings {
  latencyMs: number;
  failRate: number; // 0..1 probability of a random HTTP 500 on any /wps request
  mode: MockMode;
  scope: MockScope;
}

const PORTALS = {
  xc: { path: "/wps/portal/Home/nt/xc", loaiTbThxc: "01", title: "Thông báo tạm hoãn / gia hạn / hủy bỏ tạm hoãn xuất cảnh" },
  se: { path: "/wps/portal/Home/nt/se", loaiTbThxc: "00", title: "Thông báo sẽ tạm hoãn xuất cảnh" },
} as const;
type PortalKey = keyof typeof PORTALS;

const OFFICES = [
  ["", "Tất cả"],
  ["100", "Cục Thuế khu vực A (giả lập)"],
  ["200", "Cục Thuế khu vực B (giả lập)"],
  ["300", "Cục Thuế khu vực C (giả lập)"],
];

export function captchaAnswer(id: string): string {
  return id.slice(0, 5);
}

// ---------- minimal PNG encoder (RGB, no dependencies) ----------
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td), 0);
  return Buffer.concat([len, td, crc]);
}

const CAPTCHA_W = 130;
const CAPTCHA_H = 50;
/** A 130x50 RGB PNG: light background, one dark bar per answer character (height/colour from the char), plus a thin noise line. */
export function captchaPng(answer: string): Buffer {
  const stride = 1 + CAPTCHA_W * 3;
  const raw = Buffer.alloc(CAPTCHA_H * stride, 0xf4);
  for (let y = 0; y < CAPTCHA_H; y++) raw[y * stride] = 0; // filter type 0 per scanline
  const put = (x: number, y: number, r: number, g: number, b: number) => {
    if (x < 0 || y < 0 || x >= CAPTCHA_W || y >= CAPTCHA_H) return;
    const o = y * stride + 1 + x * 3;
    raw[o] = r; raw[o + 1] = g; raw[o + 2] = b;
  };
  for (let i = 0; i < answer.length && i < 5; i++) {
    const code = answer.charCodeAt(i);
    const h = 12 + (code % 24);
    const x0 = 8 + i * 24;
    for (let y = 25 - (h >> 1); y < 25 + (h >> 1); y++) for (let x = x0; x < x0 + 14; x++) put(x, y, (code * 37) % 120, (code * 59) % 120, (code * 83) % 120);
  }
  for (let x = 0; x < CAPTCHA_W; x++) put(x, 10 + ((x * 7) % 30), 90, 90, 90);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(CAPTCHA_W, 0);
  ihdr.writeUInt32BE(CAPTCHA_H, 4);
  ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", zlib.deflateSync(raw)),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

// ---------- HTML ----------
function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

interface RenderOpts {
  captchaId: string;
  captchaError?: boolean;
  noData?: boolean;
  rows?: string[][];
  values?: Record<string, string>;
}

const RESULT_COLUMNS = ["STT", "Mã số thuế", "Tên người nộp thuế", "Số giấy tờ", "Số thông báo", "Ngày thông báo", "Cơ quan thuế", "Loại thông báo"];

function fakeRows(portal: PortalKey): string[][] {
  const kind = portal === "xc" ? "Tạm hoãn xuất cảnh" : "Sẽ tạm hoãn xuất cảnh";
  return [
    ["1", "0000000001", "NGƯỜI NỘP THUẾ GIẢ LẬP MỘT", "000000000001", "000001/TB-MOCK", "01/01/2026", "Cục Thuế khu vực A (giả lập)", kind],
    ["2", "0000000002", "NGƯỜI NỘP THUẾ GIẢ LẬP HAI", "000000000001", "000002/TB-MOCK", "02/01/2026", "Cục Thuế khu vực B (giả lập)", kind],
  ];
}

function renderPage(portal: PortalKey, o: RenderOpts): string {
  const p = PORTALS[portal];
  const v = (k: string) => esc(o.values?.[k] ?? "");
  const txt = (id: string, label: string) => `<tr><td class="lbl">${label}</td><td><input type="text" id="${id}" name="${id}" value="${v(id)}" maxlength="50"></td></tr>`;
  const table = o.rows
    ? `<div class="result"><table class="tblResult" cellspacing="0" cellpadding="3" border="1">
<tr>${RESULT_COLUMNS.map((c) => `<th>${c}</th>`).join("")}</tr>
${o.rows.map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join("")}</tr>`).join("\n")}
</table><div class="pager">Trang 1/1</div></div>`
    : "";
  return `<!DOCTYPE html>
<html lang="vi"><head><meta charset="utf-8"><title>${p.title} (MOCK)</title>
<style>body{font-family:Arial,sans-serif;font-size:13px}.lbl{width:220px}.err{color:#c00}.tblResult th{background:#eee}</style>
</head><body>
<div id="header">CỔNG THÔNG TIN GIẢ LẬP - KHÔNG PHẢI DỮ LIỆU THẬT</div>
<div class="portlet">
<div class="ibmPortletContent">
<h3>${p.title}</h3>
<form id="frm_dngtgt" name="frm_dngtgt" method="post" action="/wps/PA_CKTT/WEB-INF/servlet/view">
<input type="hidden" name="loaiTbThxc" id="loaiTbThxc" value="${p.loaiTbThxc}">
<input type="hidden" name="cmd" id="cmd" value="search">
<input type="hidden" name="pageNumber" id="pageNumber" value="">
<table class="frmTable">
<tr><td class="lbl">Cơ quan thuế</td><td><select id="cqt" name="cqt">${OFFICES.map(([val, label]) => `<option value="${val}"${(o.values?.cqt ?? "") === val ? " selected" : ""}>${label}</option>`).join("")}</select></td></tr>
${txt("tin", "Mã số thuế")}
${txt("tenTin", "Tên người nộp thuế")}
${txt("tinCn", "Mã số thuế cá nhân")}
${txt("tenTinCn", "Tên cá nhân")}
${txt("giayTo", "Số giấy tờ (CMT/CCCD/Hộ chiếu)")}
${txt("ngayThTuStr", "Ngày ban hành từ")}
${txt("ngayThDenStr", "Ngày ban hành đến")}
<tr><td class="lbl"><label for="captcha">Mã xác nhận*</label></td>
<td><input type="text" id="captcha" name="captcha" value="" maxlength="10" autocomplete="off">
<img class="captchaImg" src="/wps/PA_CKTT/captcha.png?id=${o.captchaId}" alt="captcha" width="${CAPTCHA_W}" height="${CAPTCHA_H}">
${o.captchaError ? `<span class="err">Mã xác nhận không đúng!</span>` : ""}${o.noData ? `<span class="err">Không tìm thấy kết quả phù hợp!</span>` : ""}</td></tr>
<tr><td></td><td><input class="btnCk" type="button" value="Tìm kiếm" onclick="search();"></td></tr>
</table>
</form>
${table}
</div>
</div>
<script>
function search(){ document.getElementById('frm_dngtgt').action='${p.path}/!ut/mock'; document.getElementById('pageNumber').value=1; document.frm_dngtgt.submit(); }
</script>
</body></html>`;
}

const BLOCK_HTML = `<html><head><title>Request Rejected</title></head><body>The requested URL was rejected. Please consult with your administrator.<br><br>Your support ID is: 0000000000000000000</body></html>`;
const MALFORMED_HTML = `<!DOCTYPE html><html lang="vi"><head><meta charset="utf-8"><title>Portal</title></head><body><div class="portlet"><div class="ibmPortletContent"><h3>Đang tải`;

// ---------- server ----------
export interface MockHandle {
  port: number;
  url: string;
  settings: MockSettings;
  close(): Promise<void>;
}

export function startMock(port = Number(process.env.MOCK_PORT || 3999)): Promise<MockHandle> {
  const settings: MockSettings = { latencyMs: 0, failRate: 0, mode: "ok", scope: "all" };
  const sessions = new Map<string, { captchaId: string }>(); // JSESSIONID -> current captcha
  const held = new Set<{ res: http.ServerResponse; timer: NodeJS.Timeout }>();
  const sockets = new Set<import("node:net").Socket>();

  const releaseHeld = (status = 503) => {
    for (const h of held) {
      clearTimeout(h.timer);
      try { h.res.writeHead(status, { "content-type": "text/plain" }); h.res.end("released"); } catch { /* ignore */ }
    }
    held.clear();
  };

  const parseCookies = (req: http.IncomingMessage): Record<string, string> => {
    const out: Record<string, string> = {};
    for (const part of (req.headers.cookie || "").split(";")) {
      const i = part.indexOf("=");
      if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
    }
    return out;
  };

  const readBody = (req: http.IncomingMessage): Promise<string> =>
    new Promise((resolve, reject) => {
      const chunks: Buffer[] = [];
      req.on("data", (c) => chunks.push(c as Buffer));
      req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
      req.on("error", reject);
    });

  const sendHtml = (res: http.ServerResponse, status: number, html: string, extra: http.OutgoingHttpHeaders = {}) => {
    res.writeHead(status, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", ...extra });
    res.end(html);
  };

  /** Applies the configured fault. Returns true when the request was fully answered (or deliberately left hanging). */
  const applyFault = (req: http.IncomingMessage, res: http.ServerResponse, kind: "open" | "submit"): boolean => {
    if (settings.failRate > 0 && Math.random() < settings.failRate) {
      sendHtml(res, 500, "<html><body>Random fault (failRate)</body></html>");
      return true;
    }
    const applies = settings.scope === "all" || settings.scope === kind;
    if (!applies || settings.mode === "ok") return false;
    switch (settings.mode) {
      case "429": sendHtml(res, 429, "<html><body>Too Many Requests</body></html>", { "retry-after": "5" }); return true;
      case "403": sendHtml(res, 403, "<html><body>Forbidden</body></html>"); return true;
      case "500": sendHtml(res, 500, "<html><body>Internal Server Error</body></html>"); return true;
      case "503": sendHtml(res, 503, "<html><body>Service Unavailable</body></html>"); return true;
      case "block": sendHtml(res, 200, BLOCK_HTML); return true;
      case "malformed": sendHtml(res, 200, MALFORMED_HTML); return true;
      case "timeout": {
        const entry = { res, timer: setTimeout(() => { held.delete(entry); res.destroy(); }, 90_000) };
        held.add(entry);
        res.on("close", () => { clearTimeout(entry.timer); held.delete(entry); });
        return true;
      }
    }
    return false;
  };

  const delay = () => (settings.latencyMs > 0 ? new Promise<void>((r) => setTimeout(r, settings.latencyMs)) : Promise.resolve());

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || "/", "http://mock.local");
    const p = url.pathname;
    try {
      // ---- control endpoints ----
      if (p === "/__mock/answer") {
        const id = url.searchParams.get("id") || "";
        res.writeHead(id ? 200 : 400, { "content-type": "text/plain; charset=utf-8" });
        return res.end(id ? captchaAnswer(id) : "missing id");
      }
      if (p === "/__mock/mode") {
        if (req.method === "POST") {
          const body = await readBody(req);
          const j = body ? JSON.parse(body) : {};
          if (typeof j.latencyMs === "number") settings.latencyMs = Math.max(0, j.latencyMs);
          if (typeof j.failRate === "number") settings.failRate = Math.min(1, Math.max(0, j.failRate));
          if (typeof j.mode === "string") settings.mode = j.mode as MockMode;
          if (typeof j.scope === "string") settings.scope = j.scope as MockScope;
          if (settings.mode !== "timeout") releaseHeld();
        }
        res.writeHead(200, { "content-type": "application/json" });
        return res.end(JSON.stringify(settings));
      }
      if (!p.startsWith("/wps/")) {
        res.writeHead(404, { "content-type": "text/plain" });
        return res.end("not found");
      }

      await delay();

      // ---- captcha image ----
      if (p === "/wps/PA_CKTT/captcha.png") {
        if (applyFault(req, res, "open")) return;
        const id = url.searchParams.get("id") || "00000";
        res.writeHead(200, { "content-type": "image/png", "cache-control": "no-store, no-cache", pragma: "no-cache" });
        return res.end(captchaPng(captchaAnswer(id)));
      }

      const portal = (Object.keys(PORTALS) as PortalKey[]).find((k) => p === PORTALS[k].path || p.startsWith(PORTALS[k].path + "/"));
      if (!portal) {
        res.writeHead(404, { "content-type": "text/plain" });
        return res.end("not found");
      }

      // ---- session cookies ----
      const cookies = parseCookies(req);
      const setCookies: string[] = [];
      let sid = cookies.JSESSIONID;
      if (!sid || !sessions.has(sid)) {
        sid = "0000" + randomBytes(16).toString("hex").toUpperCase() + ":mock";
        sessions.set(sid, { captchaId: "" });
        setCookies.push(`JSESSIONID=${sid}; Path=/; HttpOnly`);
      }
      if (!cookies.TS01fb4216) setCookies.push(`TS01fb4216=${randomBytes(24).toString("hex")}; Path=/`);
      const sess = sessions.get(sid)!;
      const newCaptcha = () => { sess.captchaId = randomUUID(); return sess.captchaId; };
      const cookieHdr: http.OutgoingHttpHeaders = setCookies.length ? { "set-cookie": setCookies } : {};

      if (req.method === "GET") {
        if (applyFault(req, res, "open")) return;
        return sendHtml(res, 200, renderPage(portal, { captchaId: newCaptcha() }), cookieHdr);
      }

      if (req.method === "POST" && p === PORTALS[portal].path + "/!ut/mock") {
        const body = new URLSearchParams(await readBody(req));
        if (applyFault(req, res, "submit")) return;
        const values: Record<string, string> = {};
        for (const [k, val] of body) values[k] = val;
        const expected = sess.captchaId ? captchaAnswer(sess.captchaId) : null;
        const given = (values.captcha || "").trim();
        if (!expected || given.toLowerCase() !== expected.toLowerCase()) {
          return sendHtml(res, 200, renderPage(portal, { captchaId: newCaptcha(), captchaError: true, values }), cookieHdr);
        }
        const hit = /1$/.test((values.giayTo || "").trim()) || /1$/.test((values.tinCn || "").trim());
        if (hit) return sendHtml(res, 200, renderPage(portal, { captchaId: newCaptcha(), rows: fakeRows(portal), values }), cookieHdr);
        return sendHtml(res, 200, renderPage(portal, { captchaId: newCaptcha(), noData: true, values }), cookieHdr);
      }

      res.writeHead(405, { "content-type": "text/plain" });
      res.end("method not allowed");
    } catch (e: any) {
      if (!res.headersSent) res.writeHead(500, { "content-type": "text/plain" });
      res.end(`mock error: ${String(e?.message ?? e)}`);
    }
  });
  server.keepAliveTimeout = 5_000;
  server.on("connection", (s) => { sockets.add(s); s.on("close", () => sockets.delete(s)); });

  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => {
      const actual = (server.address() as import("node:net").AddressInfo).port;
      resolve({
        port: actual,
        url: `http://127.0.0.1:${actual}`,
        settings,
        close: () =>
          new Promise<void>((res) => {
            releaseHeld();
            server.close(() => res());
            for (const s of sockets) s.destroy();
          }),
      });
    });
  });
}

// Standalone: `npm run mock` (or `tsx src/mock/mockPortal.ts`).
const invokedDirectly = (() => {
  try {
    const self = path.resolve(fileURLToPath(import.meta.url)).toLowerCase();
    const entry = process.argv[1] ? path.resolve(process.argv[1]).toLowerCase() : "";
    return self === entry;
  } catch { return false; }
})();
if (invokedDirectly) {
  const h = await startMock();
  console.log(`[mock portal] listening at ${h.url}  (set PORTAL_BASE=${h.url} for the adapter)`);
  console.log(`[mock portal] control: POST ${h.url}/__mock/mode  {"mode":"ok|429|403|500|503|block|malformed|timeout","latencyMs":0,"failRate":0,"scope":"all|open|submit"}`);
  process.on("SIGINT", async () => { await h.close(); process.exit(0); });
}
