import type { BrowserContext } from "playwright";

/** Third-party analytics / tracking / embeds that the official pages load but that the
 *  lookup does not need. Blocking them (a) keeps the user's lookup session out of
 *  Google Analytics and the gov tracking beacon, and (b) stops a slow third party from
 *  stalling DOMContentLoaded (observed on nt/se, 2026-12-03). First-party hosts are
 *  never blocked. */
const BLOCKED_HOSTS = [
  "googletagmanager.com", "google-analytics.com", "analytics.google.com", "doubleclick.net",
  "f-emc.ngsp.gov.vn", "youtube.com", "ytimg.com", "googlevideo.com", "facebook.net", "facebook.com",
];

export async function applyBlocklist(context: BrowserContext): Promise<void> {
  await context.route("**/*", (route) => {
    let host = "";
    try { host = new URL(route.request().url()).hostname; } catch { /* ignore */ }
    if (BLOCKED_HOSTS.some((h) => host === h || host.endsWith("." + h))) return route.abort("blockedbyclient");
    return route.continue();
  });
}
