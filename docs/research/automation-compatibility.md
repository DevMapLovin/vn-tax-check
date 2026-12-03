# Automation compatibility (Phase 4, live portion) — 2026-12-03

Scope: whether the official portals tolerate legitimate, human-in-the-loop, browser-based
lookups at the rate one person would generate. All figures are from one day, one machine
in Vietnam, roughly 70 requests to `gdt.gov.vn` and 15 to `dichvuthongtin.dkkd.gov.vn`.
No stress testing against the live portals was performed, by design. Application-side
capacity is measured separately against a local mock (`load-test-report.md`).

## 1. Is a normal Playwright session accepted?

| Question | Observation |
|---|---|
| Headless Chromium (Playwright headless shell, UA contains `HeadlessChrome`) | Accepted on every load and submit: 100 % of ~40 headless page loads returned the form; 0 block pages. |
| Headed vs headless | Not compared on the portal. Not needed so far. |
| Default Playwright fingerprint, `vi-VN` locale, no UA override | Sufficient. No fingerprint changes were made and none are planned. |
| curl with a desktop Chrome UA | Accepted. |
| curl with a bare `Mozilla/5.0` UA | Rejected by the F5 WAF on `tracuunnt.gdt.gov.vn` and when reusing a session with a different UA on `gdt.gov.vn` ("Request Rejected", HTTP 200, HTML). |
| Session cookie reused with a different UA | Rejected (F5 session/UA binding). Keep every request of a session in the same context; never share cookies between contexts. |

## 2. Do repeated legitimate lookups trigger restrictions?

- 25+ user-driven submissions on nt/xc and nt/se, 6–10 s apart, 6 sessions in 5 minutes,
  plus 3 scripted smoke rounds (2 sessions each): **no 403, 429, Retry-After, CAPTCHA
  escalation or block page at any point.**
- A deliberately wrong CAPTCHA was rejected instantly (205 ms) with a fresh image and no
  cooldown.
- Concurrency: at most 2 contexts were open at once on the live portal; concurrency
  tolerance is **not measured live** and will not be probed beyond what real users need.
- Registry: ~15 searches, no CAPTCHA, no block. The owner met a "not a robot" check once
  during manual browsing on that site; the trigger is unknown and the adapter now detects
  it and stops (`CHALLENGE_REQUIRED`).

## 3. Reliability of the portal itself (the real constraint)

| Event | Count today | Detail |
|---|---|---|
| First-request stall 13–45 s on `gdt.gov.vn` | 7 observed (3 user-facing, 4 scripted) | Also reproduced with curl (19.6 s). Not UA-, HTTP/2- or tracker-related. Intermittent; stretches of several minutes. |
| Submit timeout (30 s) | 1 | 06:34 UTC, next attempt fine. |
| Registry sub-resource HTTP 500 | 1 | Harmless (a widget on the home page). |

Mitigation in the adapter: `commit` wait + form-selector wait, 12 s per attempt, 3
attempts each from a fresh context, analytics/tracking hosts blocked. Measured effect:
turns a 45 s failure into a ~25 s success during a slow stretch; does not remove it.

## 4. Session and CAPTCHA lifecycle

- One WebSphere `JSESSIONID` + F5 `TS*` cookies per context; one CAPTCHA (uuid) per
  rendered page; the uuid is single-use (a new one is issued on every re-render).
- CAPTCHA expiry: **not measured**. The PoC caps a session at 3 minutes; every user
  submit within ~1–2 minutes succeeded.
- Form after submit still contains the fields, so pagination/second search reuse the
  same page with a new CAPTCHA.

## 5. Headless and long-running behaviour

- A single Chromium process served the whole day across ~15 server restarts and dozens of
  contexts; no context leaks were observed in the PoC (contexts are closed on completion
  or after 3 min). Formal leak/RSS numbers are in the load-test report.
- `chromium.launch({ channel: "chromium" })` could not spawn on this machine (`spawn
  UNKNOWN`); the headless shell was used throughout.

## 6. Rules the PoC follows (and the product must keep)

1. Stop on the first block page, 403, 429 or increased CAPTCHA; honour `Retry-After`.
2. Human-in-the-loop CAPTCHA only; no OCR, no solver, no fingerprint changes, no proxies.
3. One isolated context per lookup; same UA/headers within a session; cookies never shared.
4. Bounded live rate: per-IP concurrency ≤ 3 and ≤ 60 sessions/hour until the operator
   is consulted; everything else is tested against the mock.
5. Treat the portal as unreliable: short timeouts, few retries, visible "source slow" state.

## 7. Unverified / open

- Behaviour under concurrency > 2 on the live portal (not to be probed without consent).
- CAPTCHA expiry window; nt/cc and nt/cd submit behaviour; pagination mechanics on a
  multi-page result (seen once: 20 rows on page 1, pager links present).
- Any per-IP daily quota. Nothing suggested one at today's volume.
