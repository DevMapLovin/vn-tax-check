import type { Page } from "playwright";

/** Detects third-party human-verification widgets (reCAPTCHA, hCaptcha, Turnstile) or
 *  "I'm not a robot" prompts. These cannot be relayed as an image like the tax portal's
 *  PNG CAPTCHA, so the lookup must stop and report CHALLENGE_REQUIRED. */
export async function detectChallenge(page: Page): Promise<string | null> {
  return page
    .evaluate(() => {
      const sel =
        ".g-recaptcha,[data-sitekey],iframe[src*='recaptcha'],iframe[src*='hcaptcha'],iframe[src*='turnstile'],script[src*='recaptcha/api'],script[src*='hcaptcha'],script[src*='turnstile'],#cf-challenge-running,.cf-turnstile";
      const el = document.querySelector(sel);
      if (el) return (el.tagName + " " + (el.getAttribute("src") || el.className || el.id || "")).slice(0, 120);
      const t = document.body?.innerText || "";
      const m = t.match(/I'm not a robot|Tôi không phải là người máy|not a robot|Verify you are human|Xác minh bạn là con người/i);
      return m ? m[0] : null;
    })
    .catch(() => null);
}
