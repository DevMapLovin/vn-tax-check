# Proposed architecture (PoC-informed, 2026-12-03)

Design goal: the smallest system that runs the demonstrated workflow for many users at
once, keeps every lookup isolated, never stores identifiers, and treats the government
portals as slow and unreliable dependencies.

## 1. Components

```
[Browser (user)] --HTTPS--> [Web app: Next.js]  --private HTTPS--> [Lookup API]
                                                                      |
                                                           +----------+-----------+
                                                           |  Browser worker(s)   |
                                                           |  Node + Playwright   |
                                                           |  1 Chromium, N ctx   |
                                                           +----------+-----------+
                                                                      |
                                        gdt.gov.vn (xc, se)  dichvuthongtin.dkkd.gov.vn
```

| Component | Responsibility | PoC equivalent |
|---|---|---|
| Web app (Next.js, static + API routes) | Identity form, per-source cards, CAPTCHA relay UI, result rendering, print view, consent text. No identifiers in URLs. | `poc/src/ui.html` |
| Lookup API (Node, same deploy as web app or a small service) | Rate limiting, abuse checks, session registry (in memory), routing a lookup to a worker, streaming status to the browser. | `poc/src/server.ts` |
| Browser worker (Node + Playwright, Docker) | One Chromium process; one isolated `BrowserContext` per lookup; adapters per source; CAPTCHA capture; screenshot; classification. Stateless except in-flight sessions. | `poc/src/adapter.ts`, `registry.ts` |
| Mock portal (test only) | Offline target for CI and load tests. | `poc/src/mock/mockPortal.ts` |
| Monitoring | Status counts, latency histograms, stall rate, block-page counter, per-source circuit state. **No payloads.** | server log lines |

Deliberately absent: database, queue broker, object storage, analytics SDK, error tracker
with request bodies. Add a queue only if measured demand exceeds one worker's capacity
(~25 concurrent contexts), and then as an in-process queue per worker first.

## 2. Lookup session lifecycle

1. Browser → API `POST /session {source}`; API picks a worker (least-loaded), worker opens
   a context, loads the official page with the 12 s × 3 retry, captures the CAPTCHA PNG,
   returns `{sessionId, captchaPng, attempts}`. Session TTL 3 min, extended on CAPTCHA
   retry, hard cap 10 min.
2. Browser shows the CAPTCHA, user types it; browser → API `POST /lookup {sessionId,
   docType, docNumber, captcha}`. The session is pinned to the worker that holds the
   context (sticky routing by sessionId → worker id; no shared state needed).
3. Worker fills, submits, classifies, screenshots, closes the context (unless
   CAPTCHA_INVALID, which returns a new image and keeps the context), returns the result.
4. API forwards the result; nothing is written anywhere. Browser keeps it in
   `sessionStorage` for printing.

Keeping a browser session alive while the user solves the CAPTCHA is just keeping the
context open in the worker's memory; this is why serverless functions are unsuitable
(execution limits, no affinity, cold starts) and a long-lived worker process is required.

## 3. Isolation and leakage prevention

- One `BrowserContext` per lookup; no shared cookies, cache or storage; contexts are
  closed on completion, error, TTL or worker shutdown (verified: 0 leaked contexts across
  ~300 mock lookups and all fault paths).
- Worker memory cap; Chromium restarted after N contexts or on RSS threshold.
- Screenshots and CAPTCHA images travel only in the API response; never written to disk;
  Playwright tracing, video and HAR disabled by configuration and by a startup assertion.
- Tracking/analytics hosts blocked inside lookup contexts (privacy and load-time).

## 4. Reliability controls

| Control | Setting from measurements |
|---|---|
| First-load timeout / attempts | 12 s × 3, fresh context each (live portal stalls 13–45 s intermittently) |
| Submit timeout | 60 s navigation, then classify |
| Retry on INCOMPLETE/UNAVAILABLE | 1 automatic retry after 5 s, then surface "nguồn chậm" with a manual retry |
| Circuit breaker per source | open after 5 consecutive SOURCE_UNAVAILABLE/ACCESS_RESTRICTED in 2 min; half-open probe every 60 s; UI shows the source as down |
| Rate limits | per IP: 3 concurrent sessions, 20 lookups/hour; global per worker: 25 contexts; respect `Retry-After` |
| Stop conditions | any block page / 403 / 429 / CHALLENGE_REQUIRED → open the breaker and alert |
| Health | `/healthz` opens a context against the mock, not the live portal |

## 5. Managed browser vs self-hosted worker

| Option | Fit |
|---|---|
| Self-hosted worker (Docker, Playwright image) on a VPS/VM | **Recommended.** Full control of location (Vietnam if required), no per-session fees, 25 contexts per 4 vCPU measured. |
| Managed browser (Browserless, Browserbase, etc.) | Adds per-minute cost, third-party sees identifiers (processor under Decree 13), region usually US/EU → cross-border transfer. Not recommended for this data. |
| Serverless functions | Unsuitable: interactive CAPTCHA wait, sticky sessions, Chromium cold start. |

## 6. Deployment shape for MVP

- 1 × worker VM (2–4 vCPU, 4–8 GB) in Vietnam if Phase 3 confirms geo-restriction,
  otherwise any region close to Vietnam (Singapore) — see `geographic-availability.md`.
- Web app + API on the same VM (simplest) or web app on a static host with the API on
  the VM. TLS via a reverse proxy (Caddy/nginx). Docker Compose, two containers.
- Second worker only when p95 queue wait > 5 s at peak; sticky routing by sessionId.

## 7. Open design items

- Pagination on multi-page results (fetch page 2+ automatically? needs no CAPTCHA re-entry
  per the `goToPage` mechanism, to be verified).
- Semantic model for hits (suspension vs extension vs cancellation) once a hit page has
  been captured; `result-model.md` to follow.
- Registry's "not a robot" trigger: detect and link out (done); no automation of it.
