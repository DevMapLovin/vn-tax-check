// Playwright adapter for the Vietnamese Tax Department public lookup portals.
// Human-in-the-loop: the CAPTCHA image is handed to the requesting user; nothing
// here attempts to read or solve it. One isolated browser context per lookup.

import { chromium, type Browser, type BrowserContext, type Page } from "playwright";
import { detectChallenge } from "./challenge.js";
import { applyBlocklist } from "./blocklist.js";

export type Portal = "xc" | "se";
export type DocType = "cccd" | "cmnd" | "passport" | "mst";

/** Base origin of the portal. Overridable (PORTAL_BASE) so a local mock can stand in for load tests. */
function portalBase(): string {
  return (process.env.PORTAL_BASE ?? "https://gdt.gov.vn").replace(/\/+$/, "");
}

export const PORTALS: Record<Portal, { url: string; title: string; loaiTbThxc: string }> = {
  xc: {
    get url() { return portalBase() + "/wps/portal/Home/nt/xc"; },
    title: "Thông báo tạm hoãn / gia hạn / hủy bỏ tạm hoãn xuất cảnh",
    loaiTbThxc: "01",
  },
  se: {
    get url() { return portalBase() + "/wps/portal/Home/nt/se"; },
    title: "Thông báo sẽ tạm hoãn xuất cảnh",
    loaiTbThxc: "00",
  },
};

export type LookupStatus =
  | "NO_RECORD_FOUND"
  | "RECORDS_FOUND" // raw rows returned; semantic classification (notice / extension / cancellation) is left to the parser layer
  | "CAPTCHA_INVALID"
  | "CHALLENGE_REQUIRED"
  | "ACCESS_RESTRICTED"
  | "SOURCE_UNAVAILABLE"
  | "INCOMPLETE_LOOKUP"
  | "UNKNOWN";

export interface LookupResult {
  status: LookupStatus;
  portal: Portal;
  sourceUrl: string;
  lookupTimestamp: string;
  httpStatus?: number;
  finalUrl?: string;
  elapsedMs: number;
  message?: string;
  columns?: string[];
  rows?: string[][];
  pageHint?: string; // text surrounding the result area, for diagnosis (identifiers not included by caller)
  pager?: string[]; // visible pagination links, when the portal returned more than one page
  newCaptchaPng?: string; // base64, when the portal re-issued a CAPTCHA
  screenshotJpeg?: string; // base64 JPEG of the official result page, for the user's own record (never logged)
}

export interface Session {
  id: string;
  portal: Portal;
  createdAt: number;
  context: BrowserContext;
  page: Page;
}

let browser: Browser | null = null;

async function getBrowser(headless: boolean): Promise<Browser> {
  if (!browser) {
    browser = await chromium.launch({ headless });
    browser.on("disconnected", () => (browser = null));
  }
  return browser;
}

/** Test/diagnostics only: the shared browser (null before first use), e.g. to count leaked contexts. */
export function getBrowserForTests(): Browser | null {
  return browser;
}

const BLOCK_MARKER = "Request Rejected";

export interface TaxOffice { value: string; label: string }

// Observed 2026-12-03: the portal intermittently takes 20–45 s to answer the FIRST request
// of a new session (also from curl), while a retry answers in <1 s. Likely one slow cluster
// member behind the load balancer; a fresh context opens a new connection/session and
// usually lands elsewhere. So: short per-attempt timeout, few attempts, fresh context each.
const FIRST_LOAD_TIMEOUT_MS = 12_000;
const FIRST_LOAD_ATTEMPTS = 3;

export async function openSession(portal: Portal, opts: { headless?: boolean } = {}): Promise<{ session: Session; captchaPng: string; loadMs: number; loadAttempts: number; httpStatus: number; taxOffices: TaxOffice[] }> {
  const b = await getBrowser(opts.headless ?? true);
  const t0 = Date.now();
  let context: BrowserContext | null = null;
  let page: Page | null = null;
  let resp: Awaited<ReturnType<Page["goto"]>> = null;
  let attempts = 0;
  let lastErr: unknown = null;
  while (attempts < FIRST_LOAD_ATTEMPTS) {
    attempts++;
    context = await b.newContext({
      locale: "vi-VN",
      viewport: { width: 1100, height: 800 },
      // No tracing, no video, no HAR: the page will contain personal identifiers.
    });
    await applyBlocklist(context);
    page = await context.newPage();
    try {
      // "commit" = first-party HTML received; the form selector wait below is the real check.
      resp = await page.goto(PORTALS[portal].url, { waitUntil: "commit", timeout: FIRST_LOAD_TIMEOUT_MS });
      break;
    } catch (e) {
      lastErr = e;
      await context.close().catch(() => {});
      context = null; page = null;
    }
  }
  if (!context || !page) {
    throw new AdapterError("SOURCE_UNAVAILABLE", `Portal did not answer within ${FIRST_LOAD_TIMEOUT_MS / 1000}s on ${attempts} attempts: ${String((lastErr as any)?.message ?? lastErr).split("\n")[0]}`);
  }
  const httpStatus = resp?.status() ?? 0;
  try {
    const body = await page.content();
    if (body.includes(BLOCK_MARKER)) {
      throw new AdapterError("ACCESS_RESTRICTED", `Portal returned a WAF block page (HTTP ${httpStatus})`);
    }
    const ch = await detectChallenge(page);
    if (ch) {
      throw new AdapterError("CHALLENGE_REQUIRED", `Third-party human verification shown: ${ch}`);
    }
    await page.waitForSelector("#frm_dngtgt", { timeout: 20_000 });
    const captchaPng = await captureCaptcha(page);
    const taxOffices: TaxOffice[] = await page.$$eval("#cqt option", (os) => os.map((o) => ({ value: (o as HTMLOptionElement).value, label: (o.textContent || "").trim() })));
    const session: Session = { id: cryptoId(), portal, createdAt: Date.now(), context, page };
    return { session, captchaPng, loadMs: Date.now() - t0, loadAttempts: attempts, httpStatus, taxOffices };
  } catch (e) {
    // Whatever failed after the first response (block page, challenge, missing form, CAPTCHA not
    // rendered), the context must not outlive the error: the caller never gets a session to close.
    await context.close().catch(() => {});
    if (e instanceof AdapterError) throw e;
    throw new AdapterError("SOURCE_UNAVAILABLE", `Lookup form did not load (HTTP ${httpStatus}): ${String((e as any)?.message ?? e).split("\n")[0]}`);
  }
}

async function captureCaptcha(page: Page): Promise<string> {
  const img = page.locator("#frm_dngtgt img.captchaImg").first();
  await img.waitFor({ state: "visible", timeout: 15_000 });
  // Wait until the image has actually loaded (naturalWidth > 0).
  await page.waitForFunction(() => {
    const i = document.querySelector("#frm_dngtgt img.captchaImg") as HTMLImageElement | null;
    return !!i && i.complete && i.naturalWidth > 0;
  }, undefined, { timeout: 15_000 });
  const buf = await img.screenshot({ type: "png" });
  return buf.toString("base64");
}

export interface LookupInput {
  docType?: DocType;
  docNumber?: string; // kept as string; leading zeros preserved; may be empty for a browse-by-office search
  captcha: string;
  taxOffice?: string; // value of the cqt select, "" = all
  dateFrom?: string; // dd/mm/yyyy, notice issue date
  dateTo?: string; // dd/mm/yyyy
}

export async function submitLookup(session: Session, input: LookupInput): Promise<LookupResult> {
  const { page, portal } = session;
  const t0 = Date.now();
  const base: Pick<LookupResult, "portal" | "sourceUrl" | "lookupTimestamp"> = {
    portal,
    sourceUrl: PORTALS[portal].url,
    lookupTimestamp: new Date().toISOString(),
  };
  try {
    const docNumber = (input.docNumber ?? "").trim();
    await page.fill("#giayTo", "");
    await page.fill("#tinCn", "");
    if (docNumber) await page.fill(input.docType === "mst" ? "#tinCn" : "#giayTo", docNumber);
    if (input.taxOffice !== undefined) await page.selectOption("#cqt", input.taxOffice);
    // The date inputs are jQuery.tools dateinput widgets; set the value directly and fire change.
    for (const [sel, val] of [["#ngayThTuStr", input.dateFrom], ["#ngayThDenStr", input.dateTo]] as const) {
      if (val) await page.$eval(sel, (el, v) => { (el as HTMLInputElement).value = v; el.dispatchEvent(new Event("change", { bubbles: true })); }, val);
    }
    await page.fill("#captcha", input.captcha);

    const [resp] = await Promise.all([
      page.waitForNavigation({ waitUntil: "domcontentloaded", timeout: 60_000 }).catch(() => null),
      page.click("#frm_dngtgt input.btnCk"),
    ]);
    await page.waitForLoadState("domcontentloaded").catch(() => {});
    const httpStatus = resp?.status();
    const finalUrl = page.url();
    const html = await page.content();
    const elapsedMs = Date.now() - t0;

    if (html.includes(BLOCK_MARKER)) {
      return { ...base, status: "ACCESS_RESTRICTED", httpStatus, finalUrl, elapsedMs, message: "WAF block page after submit" };
    }
    const ch = await detectChallenge(page);
    if (ch) return { ...base, status: "CHALLENGE_REQUIRED", httpStatus, finalUrl, elapsedMs, message: ch };
    if (httpStatus && httpStatus >= 500) {
      return { ...base, status: "SOURCE_UNAVAILABLE", httpStatus, finalUrl, elapsedMs };
    }
    if (httpStatus === 403 || httpStatus === 429) {
      return { ...base, status: "ACCESS_RESTRICTED", httpStatus, finalUrl, elapsedMs };
    }

    const parsed = await parseResultArea(page, docNumber);
    const screenshotJpeg = await snapshot(page);
    const newCaptchaPng = parsed.formStillPresent ? await captureCaptcha(page).catch(() => undefined) : undefined;

    if (parsed.captchaError) {
      return { ...base, status: "CAPTCHA_INVALID", httpStatus, finalUrl, elapsedMs, message: parsed.message, pageHint: parsed.hint, newCaptchaPng, screenshotJpeg };
    }
    if (parsed.rows.length > 0) {
      return { ...base, status: "RECORDS_FOUND", httpStatus, finalUrl, elapsedMs, columns: parsed.columns, rows: parsed.rows, pageHint: parsed.hint, pager: parsed.pager, newCaptchaPng, screenshotJpeg };
    }
    if (parsed.noData) {
      return { ...base, status: "NO_RECORD_FOUND", httpStatus, finalUrl, elapsedMs, message: parsed.message, pageHint: parsed.hint, newCaptchaPng, screenshotJpeg };
    }
    return { ...base, status: "UNKNOWN", httpStatus, finalUrl, elapsedMs, message: parsed.message, pageHint: parsed.hint, newCaptchaPng, screenshotJpeg };
  } catch (e: any) {
    return { ...base, status: "INCOMPLETE_LOOKUP", elapsedMs: Date.now() - t0, message: String(e?.message ?? e) };
  }
}

interface Parsed {
  formStillPresent: boolean;
  captchaError: boolean;
  noData: boolean;
  message?: string;
  columns: string[];
  rows: string[][];
  hint: string;
  pager?: string[];
}

async function parseResultArea(page: Page, docNumber: string): Promise<Parsed> {
  const raw = await page.evaluate(() => {
    const portlet = document.querySelector("#frm_dngtgt")?.closest(".portlet, .ibmPortletContent, td, div") ?? document.body;
    const main = document.querySelector("#frm_dngtgt")?.parentElement?.parentElement ?? document.body;
    // innerText excludes <script>/<style> contents; textContent does not.
    const text = ((main as HTMLElement).innerText || "").replace(/\s+/g, " ").trim();
    // Candidate result tables: tables with a header row and at least one data row, not the form layout table.
    const tables = [...main.querySelectorAll("table")].filter((t) => !t.querySelector("input, select"));
    const cand = tables
      .map((t) => {
        const trs = [...t.querySelectorAll("tr")];
        const rows = trs.map((tr) => [...tr.querySelectorAll("th,td")].map((c) => (c.textContent || "").replace(/\s+/g, " ").trim()));
        return rows.filter((r) => r.some((c) => c));
      })
      .filter((rows) => rows.length >= 1 && rows[0].length >= 3)
      .sort((a, b) => b.length - a.length)[0];
    return {
      formStillPresent: !!document.querySelector("#frm_dngtgt"),
      pager: [...main.querySelectorAll("a[href*='goToPage'], a[onclick*='goToPage']")].map((a) => (a.textContent || "").trim()).filter(Boolean).slice(0, 20),
      text,
      columns: cand ? cand[0] : [],
      rows: cand ? cand.slice(1) : [],
      _p: !!portlet,
    };
  });
  const c = classifyResultText(raw.text);
  // Hint: a window of text after the form, with the submitted number redacted.
  const idx = raw.text.indexOf("Tìm kiếm");
  let hint = raw.text.slice(idx >= 0 ? idx : 0, (idx >= 0 ? idx : 0) + 600);
  if (docNumber) hint = hint.split(docNumber).join("[redacted]");
  return {
    formStillPresent: raw.formStillPresent,
    captchaError: c.captchaError,
    noData: c.noData,
    message: c.message,
    columns: raw.columns,
    rows: raw.rows.map((r) => r.map((c) => c)), // identifiers are the user's own; not logged by caller
    hint,
    pager: raw.pager,
  };
}


/** Pure classification of the visible portlet text after a submit. Exported for tests. */
export function classifyResultText(visibleText: string): { noData: boolean; captchaError: boolean; message?: string } {
  // Drop the form label "Mã xác nhận*" so it cannot be mistaken for a message.
  const text = visibleText.replace(/\s+/g, " ").replace(/Mã xác nhận\s*\*/g, " ");
  // Observed 2026-12-03: a successful search with no hits renders "Không tìm thấy kết quả phù hợp!".
  const noData = /không tìm thấy kết quả phù hợp|không (có|tìm thấy) (dữ liệu|kết quả|bản ghi)|không tồn tại|0 bản ghi/i.test(text);
  // Exact wrong-CAPTCHA wording is still unobserved; only accept explicit phrasing.
  const captchaError =
    !noData && /(mã xác nhận|mã captcha|captcha)\s*(không đúng|không chính xác|không hợp lệ|sai|đã hết hạn)|(nhập|vui lòng nhập)[^.!]{0,30}mã xác nhận/i.test(text);
  const message = text.match(/(mã xác nhận[^.!]{0,80}[.!]?|không (có|tìm thấy)[^.!]{0,80}[.!]?)/i)?.[0]?.trim();
  return { noData, captchaError, message };
}

/** Full-page JPEG of the official page as the user would see it. Kept in memory only. */
export async function snapshot(page: Page): Promise<string | undefined> {
  try {
    const buf = await page.screenshot({ type: "jpeg", quality: 55, fullPage: true });
    return buf.toString("base64");
  } catch {
    return undefined;
  }
}

export async function closeSession(session: Session): Promise<void> {
  await session.context.close().catch(() => {});
}

export async function shutdown(): Promise<void> {
  await browser?.close().catch(() => {});
  browser = null;
}

export class AdapterError extends Error {
  constructor(public status: LookupStatus, message: string) {
    super(message);
  }
}

function cryptoId(): string {
  return Math.random().toString(36).slice(2) + Date.now().toString(36);
}
