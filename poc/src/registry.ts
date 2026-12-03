// Playwright adapter for the National Business Registration Portal's public
// "Vai trò của cá nhân" (individual's roles) filter. No CAPTCHA, no login.
// Any hit is only a candidate: legacy 9-digit CMND numbers are reused across people,
// so the caller must show enterprise + representative details for the user to compare.

import { chromium, type Browser } from "playwright";
import { detectChallenge } from "./challenge.js";
import { applyBlocklist } from "./blocklist.js";

// The product page URL carries a per-session "h=" token; a fresh context must enter via
// the home page and follow the "Vai trò của cá nhân" link (ASP.NET postback).
export const REGISTRY_HOME = "https://dichvuthongtin.dkkd.gov.vn/inf/default.aspx";
export const REGISTRY_URL = "https://dichvuthongtin.dkkd.gov.vn/inf/Forms/Products/ProductCatalog.aspx";

export type RegistryDocType = "cccd" | "cancuoc" | "cmnd" | "passport" | "eid";
// Option values observed on the portal's "Loại Giấy chứng thực cá nhân" select (2026-12-03).
const DOC_TYPE_VALUE: Record<RegistryDocType, string> = {
  eid: "99", // Định danh điện tử
  cancuoc: "18", // Căn cước (2024 card)
  cccd: "17", // Thẻ căn cước công dân (12-digit)
  cmnd: "3", // Chứng minh nhân dân (9-digit)
  passport: "4", // Hộ chiếu Việt Nam
};

const SEL = {
  docType: "#ctl00_C_UC_PERS_LIST1_PERSON_IDENT_TYPE_IDFilterFld",
  docNo: "#ctl00_C_UC_PERS_LIST1_PERS_DOC_NOFilterFld",
  name: "#ctl00_C_UC_PERS_LIST1_FIRST_NAMEFilterFld",
  search: "input[name='ctl00$C$UC_PERS_LIST1$BtnFilter']",
  table: "#ctl00_C_UC_PERS_LIST1_CtlList",
  empty: "#LblListEmptyDataText",
};

export type RegistryStatus =
  | "NO_ROLE_FOUND"
  | "ROLE_CANDIDATES_FOUND" // one or more rows; identity NOT confirmed
  | "CHALLENGE_REQUIRED" // reCAPTCHA / hCaptcha / Turnstile shown; cannot be relayed headless
  | "ACCESS_RESTRICTED"
  | "SOURCE_UNAVAILABLE"
  | "INCOMPLETE_LOOKUP"
  | "UNKNOWN";

export interface RegistryResult {
  status: RegistryStatus;
  sourceUrl: string;
  lookupTimestamp: string;
  httpStatus?: number;
  elapsedMs: number;
  total?: number;
  columns?: string[];
  rows?: string[][];
  message?: string;
  screenshotJpeg?: string; // base64 JPEG of the official page; in-memory only
}

export interface RegistryInput {
  /** Optional. The portal lists the document type per row, and filtering by type was
   *  suspected of dropping real rows (observed 2026-12-03), so the default is no type filter. */
  docType?: RegistryDocType;
  docNumber?: string; // at least one of docNumber / fullName is required
  fullName?: string;
}

let browser: Browser | null = null;
async function getBrowser(headless: boolean) {
  if (!browser) {
    browser = await chromium.launch({ headless });
    browser.on("disconnected", () => (browser = null));
  }
  return browser;
}

export async function registryLookup(input: RegistryInput, opts: { headless?: boolean } = {}): Promise<RegistryResult> {
  const t0 = Date.now();
  const base = { sourceUrl: REGISTRY_URL, lookupTimestamp: new Date().toISOString() };
  const b = await getBrowser(opts.headless ?? true);
  let context = await b.newContext({ locale: "vi-VN", viewport: { width: 1200, height: 900 } });
  let loadAttempts = 0;
  try {
    await applyBlocklist(context);
    let page = await context.newPage();
    let resp: Awaited<ReturnType<typeof page.goto>> = null;
    // Same first-request stall pattern as the tax portal: short timeout, fresh context per retry.
    for (;;) {
      loadAttempts++;
      try { resp = await page.goto(REGISTRY_HOME, { waitUntil: "commit", timeout: 12_000 }); break; }
      catch (e) {
        if (loadAttempts >= 3) return { ...base, status: "SOURCE_UNAVAILABLE", elapsedMs: Date.now() - t0, message: `home page did not answer within 12s on ${loadAttempts} attempts` };
        await context.close().catch(() => {});
        context = await b.newContext({ locale: "vi-VN", viewport: { width: 1200, height: 900 } });
        await applyBlocklist(context);
        page = await context.newPage();
      }
    }
    const httpStatus = resp?.status() ?? 0;
    if (httpStatus >= 500) return { ...base, status: "SOURCE_UNAVAILABLE", httpStatus, elapsedMs: Date.now() - t0 };
    if (httpStatus === 403 || httpStatus === 429) return { ...base, status: "ACCESS_RESTRICTED", httpStatus, elapsedMs: Date.now() - t0 };
    let ch = await detectChallenge(page);
    if (ch) return { ...base, status: "CHALLENGE_REQUIRED", httpStatus, elapsedMs: Date.now() - t0, message: ch };
    const link = page.locator("a", { hasText: "Vai trò của cá nhân" }).first();
    await link.waitFor({ state: "visible", timeout: 20_000 });
    await Promise.all([page.waitForNavigation({ waitUntil: "domcontentloaded", timeout: 45_000 }).catch(() => null), link.click()]);
    ch = await detectChallenge(page);
    if (ch) return { ...base, status: "CHALLENGE_REQUIRED", httpStatus, elapsedMs: Date.now() - t0, message: ch };
    await page.waitForSelector(SEL.docNo, { timeout: 20_000 });

    const docNumber = (input.docNumber ?? "").trim();
    const fullName = (input.fullName ?? "").trim();
    if (!docNumber && !fullName) return { ...base, status: "UNKNOWN", elapsedMs: Date.now() - t0, message: "docNumber or fullName required" };
    const typeValue = input.docType ? DOC_TYPE_VALUE[input.docType] : "";
    if (typeValue) await page.selectOption(SEL.docType, typeValue);
    if (docNumber) await page.fill(SEL.docNo, docNumber);
    if (fullName) await page.fill(SEL.name, fullName);

    // Observed 2026-12-03: the filter is an ASP.NET AJAX *partial* postback (UpdatePanel).
    // No navigation happens; the grid is patched in place after the response is consumed.
    // Reading the DOM as soon as the response arrives sees the OLD empty-state label and
    // yields a false NO_ROLE_FOUND. Hook the PageRequestManager endRequest event instead.
    const hooked = await page.evaluate(() => {
      const w = window as any;
      const prm = w.Sys?.WebForms?.PageRequestManager?.getInstance?.();
      if (!prm) return false;
      w.__ajaxDone = false;
      prm.add_endRequest(() => { w.__ajaxDone = true; });
      return true;
    });
    const [postResp] = await Promise.all([
      page.waitForResponse((r) => r.request().method() === "POST" && r.url().includes("ProductCatalog.aspx"), { timeout: 60_000 }).catch(() => null),
      page.click(SEL.search),
    ]);
    if (hooked) {
      await page.waitForFunction(() => (window as any).__ajaxDone === true, undefined, { timeout: 60_000 });
    } else {
      // Fallback: let the response be applied; a full postback would navigate instead.
      await page.waitForLoadState("networkidle", { timeout: 30_000 }).catch(() => {});
      await page.waitForTimeout(750);
    }
    ch = await detectChallenge(page);
    if (ch) return { ...base, status: "CHALLENGE_REQUIRED", httpStatus, elapsedMs: Date.now() - t0, message: ch };
    await page.waitForSelector(SEL.table, { timeout: 30_000 });
    const st = postResp?.status() ?? httpStatus;
    if (st >= 500) return { ...base, status: "SOURCE_UNAVAILABLE", httpStatus: st, elapsedMs: Date.now() - t0 };

    // Guard against a false NO_ROLE_FOUND: the empty-state label is also shown before any
    // search runs, so require that the postback happened and the filter survived it.
    const echoed = await page.inputValue(SEL.docNo).catch(() => "");
    const echoedName = await page.inputValue(SEL.name).catch(() => "");
    const echoedType = await page.inputValue(SEL.docType).catch(() => "");
    if (!postResp || echoed !== docNumber || echoedName !== fullName || echoedType !== typeValue) {
      return { ...base, status: "UNKNOWN", httpStatus: st, elapsedMs: Date.now() - t0, message: !postResp ? "no search POST observed" : "filter values not echoed after postback" };
    }
    const parsed = await page.evaluate((sel) => {
      const table = document.querySelector(sel.table) as HTMLTableElement | null;
      const empty = !!document.querySelector(sel.empty);
      const rows = table ? [...table.rows].map((r) => [...r.cells].map((c) => (c.textContent || "").replace(/\s+/g, " ").trim())) : [];
      const totalText = (document.body.innerText.match(/Tổng cộng:\s*(\d+)/) || [])[1];
      const validation = [...document.querySelectorAll(".error, .validator, [id*=Validator], [id*=Lbl][class*=err]")]
        .map((e) => (e.textContent || "").trim()).filter(Boolean).join(" | ");
      return { empty, rows, total: totalText ? Number(totalText) : undefined, validation };
    }, SEL);

    const elapsedMs = Date.now() - t0;
    const screenshotJpeg = await page.screenshot({ type: "jpeg", quality: 55, fullPage: true }).then((b) => b.toString("base64")).catch(() => undefined);
    if (parsed.empty) return { ...base, status: "NO_ROLE_FOUND", httpStatus: st, elapsedMs, total: parsed.total ?? 0, message: parsed.validation || undefined, screenshotJpeg };
    const dataRows = parsed.rows.filter((r) => r.some(Boolean));
    if (dataRows.length >= 2) {
      return { ...base, status: "ROLE_CANDIDATES_FOUND", httpStatus: st, elapsedMs, total: parsed.total ?? dataRows.length - 1, columns: dataRows[0], rows: dataRows.slice(1), screenshotJpeg };
    }
    return { ...base, status: "UNKNOWN", httpStatus: st, elapsedMs, total: parsed.total, message: parsed.validation || "result table not recognised", screenshotJpeg };
  } catch (e: any) {
    const pg = context.pages()[0];
    const ch = pg ? await detectChallenge(pg) : null;
    if (ch) return { ...base, status: "CHALLENGE_REQUIRED", elapsedMs: Date.now() - t0, message: ch };
    return { ...base, status: "INCOMPLETE_LOOKUP", elapsedMs: Date.now() - t0, message: String(e?.message ?? e).slice(0, 300) };
  } finally {
    await context.close().catch(() => {});
  }
}

export async function registryShutdown() {
  await browser?.close().catch(() => {});
  browser = null;
}
