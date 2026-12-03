// Browser launcher that works both locally (full Playwright + its Chromium) and on
// Vercel functions (playwright-core + @sparticuz/chromium, a Lambda-sized Chromium).
import type { Browser } from "playwright-core";

let browser: Browser | null = null;

export function isServerless(): boolean {
  return !!process.env.VERCEL || !!process.env.AWS_LAMBDA_FUNCTION_NAME;
}

export async function getBrowser(headless = true): Promise<Browser> {
  if (browser) return browser;
  if (isServerless()) {
    const [{ chromium }, sparticuz] = await Promise.all([import("playwright-core"), import("@sparticuz/chromium")]);
    const sp: any = (sparticuz as any).default ?? sparticuz;
    browser = await chromium.launch({
      executablePath: await sp.executablePath(),
      args: sp.args,
      headless: true,
    });
  } else {
    const { chromium } = await import("playwright");
    browser = (await chromium.launch({ headless })) as unknown as Browser;
  }
  browser.on("disconnected", () => (browser = null));
  return browser;
}

/** The currently launched browser, if any (no launch). */
export function currentBrowser(): Browser | null {
  return browser;
}

export async function closeBrowser(): Promise<void> {
  await browser?.close().catch(() => {});
  browser = null;
}
