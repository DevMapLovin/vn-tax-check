// Stateless (serverless-friendly) variant of the tax-portal lookup.
//
// The portal's CAPTCHA is bound to its server-side session (JSESSIONID + F5 cookies) and
// the uuid on the page — not to our browser process. So invocation 1 opens the page,
// returns the CAPTCHA image plus a sealed token (cookies, form action URL, user agent),
// and closes its browser. Invocation 2 restores the cookies into a fresh context and
// replays the form POST with the user's CAPTCHA answer, then classifies the HTML.
import type { Cookie } from "playwright-core";
import { PORTALS, type Portal, type DocType, type LookupResult, parseResultArea, AdapterError } from "./adapter.js";
import { getBrowser } from "./launch.js";
import { applyBlocklist } from "./blocklist.js";
import { detectChallenge } from "./challenge.js";
import { sealToken, openToken } from "./token.js";

interface TokenPayload { portal: Portal; cookies: Cookie[]; actionUrl: string; ua: string }

const BLOCK_MARKER = "Request Rejected";
const FIRST_LOAD_TIMEOUT_MS = 12_000;
const FIRST_LOAD_ATTEMPTS = 3;

export async function openStatelessSession(portal: Portal): Promise<{ token: string; captchaPng: string; captchaId?: string; loadMs: number; loadAttempts: number; httpStatus: number }> {
  const b = await getBrowser(true);
  const t0 = Date.now();
  let attempts = 0;
  let lastErr: unknown = null;
  while (attempts < FIRST_LOAD_ATTEMPTS) {
    attempts++;
    const context = await b.newContext({ locale: "vi-VN", viewport: { width: 1100, height: 800 } });
    await applyBlocklist(context);
    const page = await context.newPage();
    try {
      const resp = await page.goto(PORTALS[portal].url, { waitUntil: "commit", timeout: FIRST_LOAD_TIMEOUT_MS });
      const httpStatus = resp?.status() ?? 0;
      const body = await page.content();
      if (body.includes(BLOCK_MARKER)) throw new AdapterError("ACCESS_RESTRICTED", `WAF block page (HTTP ${httpStatus})`);
      const ch = await detectChallenge(page);
      if (ch) throw new AdapterError("CHALLENGE_REQUIRED", ch);
      await page.waitForSelector("#frm_dngtgt img.captchaImg", { timeout: 20_000 });
      await page.waitForFunction(() => { const i = document.querySelector("#frm_dngtgt img.captchaImg") as HTMLImageElement | null; return !!i && i.complete && i.naturalWidth > 0; }, undefined, { timeout: 15_000 });
      const captchaPng = (await page.locator("#frm_dngtgt img.captchaImg").first().screenshot({ type: "png" })).toString("base64");
      const captchaId = (await page.$eval("#frm_dngtgt img.captchaImg", (i) => (i as HTMLImageElement).src).catch(() => "")).match(/id=([0-9a-f-]+)/)?.[1];
      const actionUrl = await page.evaluate(() => {
        const m = (document.documentElement.innerHTML.match(/function search\s*\(\)\s*\{[\s\S]*?action\s*=\s*['"]([^'"]+)['"]/) || [])[1];
        return m ? new URL(m, location.href).href : null;
      });
      if (!actionUrl) throw new AdapterError("UNKNOWN", "search action URL not found on page");
      const ua = await page.evaluate(() => navigator.userAgent);
      const cookies = await context.cookies();
      await context.close();
      const payload: TokenPayload = { portal, cookies, actionUrl, ua };
      return { token: sealToken(payload), captchaPng, captchaId, loadMs: Date.now() - t0, loadAttempts: attempts, httpStatus };
    } catch (e) {
      await context.close().catch(() => {});
      if (e instanceof AdapterError) throw e;
      lastErr = e;
    }
  }
  throw new AdapterError("SOURCE_UNAVAILABLE", `Portal did not answer within ${FIRST_LOAD_TIMEOUT_MS / 1000}s on ${attempts} attempts: ${String((lastErr as any)?.message ?? lastErr).split("\n")[0]}`);
}

export interface StatelessInput { docType?: DocType; docNumber?: string; captcha: string }

export async function submitStateless(token: string, input: StatelessInput): Promise<LookupResult & { newToken?: string; newCaptchaId?: string }> {
  const t0 = Date.now();
  let payload: TokenPayload;
  try { payload = openToken<TokenPayload>(token); }
  catch { return { status: "INCOMPLETE_LOOKUP", portal: "xc", sourceUrl: "", lookupTimestamp: new Date().toISOString(), elapsedMs: 0, message: "Phiên đã hết hạn, hãy bấm tra cứu lại." }; }
  const { portal, cookies, actionUrl, ua } = payload;
  const base = { portal, sourceUrl: PORTALS[portal].url, lookupTimestamp: new Date().toISOString() };
  const b = await getBrowser(true);
  const context = await b.newContext({ locale: "vi-VN", userAgent: ua, viewport: { width: 1100, height: 800 } });
  try {
    await context.addCookies(cookies);
    const page = await context.newPage();
    const docNumber = (input.docNumber ?? "").trim();
    const form: Record<string, string> = {
      loaiTbThxc: PORTALS[portal].loaiTbThxc, cmd: "search", cqt: "", tin: "", tenTin: "", tinCn: "", tenTinCn: "", giayTo: "",
      ngayThTuStr: "", ngayThDenStr: "", captcha: input.captcha, pageNumber: "1",
    };
    if (docNumber) form[input.docType === "mst" ? "tinCn" : "giayTo"] = docNumber;
    const resp = await page.request.post(actionUrl, { form, timeout: 60_000 });
    const httpStatus = resp.status();
    const html = await resp.text();
    const elapsedMs = Date.now() - t0;
    if (html.includes(BLOCK_MARKER)) return { ...base, status: "ACCESS_RESTRICTED", httpStatus, elapsedMs, message: "WAF block page after submit" };
    if (httpStatus >= 500) return { ...base, status: "SOURCE_UNAVAILABLE", httpStatus, elapsedMs };
    if (httpStatus === 403 || httpStatus === 429) return { ...base, status: "ACCESS_RESTRICTED", httpStatus, elapsedMs };

    // Render the returned HTML (with the portal as base so CSS/images resolve) to reuse
    // the DOM-based parser and to produce the user's screenshot.
    await page.setContent(html.replace(/<head([^>]*)>/i, `<head$1><base href="${PORTALS[portal].url}">`), { waitUntil: "load", timeout: 20_000 }).catch(() => {});
    const ch = await detectChallenge(page);
    if (ch) return { ...base, status: "CHALLENGE_REQUIRED", httpStatus, elapsedMs, message: ch };
    const parsed = await parseResultArea(page, docNumber);
    const screenshotJpeg = await page.screenshot({ type: "jpeg", quality: 55, fullPage: true }).then((x) => x.toString("base64")).catch(() => undefined);

    let newCaptchaPng: string | undefined;
    let newToken: string | undefined;
    if (parsed.captchaError) {
      // The portal re-issued a CAPTCHA bound to the same session; fetch it with the
      // (possibly refreshed) cookies and hand back a new token.
      const m = html.match(/captcha\.png\?id=[0-9a-f-]+/);
      if (m) {
        const img = await page.request.get(new URL("/wps/PA_CKTT/" + m[0], PORTALS[portal].url).href, { timeout: 20_000 }).catch(() => null);
        if (img && img.ok()) {
          newCaptchaPng = Buffer.from(await img.body()).toString("base64");
          newToken = sealToken({ portal, cookies: await context.cookies(), actionUrl, ua } satisfies TokenPayload);
        }
      }
      return { ...base, status: "CAPTCHA_INVALID", httpStatus, elapsedMs, message: parsed.message, newCaptchaPng, newToken, newCaptchaId: m?.[0].match(/id=([0-9a-f-]+)/)?.[1], screenshotJpeg };
    }
    if (parsed.rows.length > 0) return { ...base, status: "RECORDS_FOUND", httpStatus, elapsedMs, columns: parsed.columns, rows: parsed.rows, pager: parsed.pager, screenshotJpeg };
    if (parsed.noData) return { ...base, status: "NO_RECORD_FOUND", httpStatus, elapsedMs, message: parsed.message, screenshotJpeg };
    return { ...base, status: "UNKNOWN", httpStatus, elapsedMs, message: parsed.message, pageHint: parsed.hint, screenshotJpeg };
  } catch (e: any) {
    return { ...base, status: "INCOMPLETE_LOOKUP", elapsedMs: Date.now() - t0, message: String(e?.message ?? e).slice(0, 300) };
  } finally {
    await context.close().catch(() => {});
  }
}
