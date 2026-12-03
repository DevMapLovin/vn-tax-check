# Application-side load test report (controlled, offline) — 2026-12-03

**Nothing in this report touched the live government portals.** The adapter was pointed at
a local mock (`poc/src/mock/mockPortal.ts`) that reproduces the exit-suspension form, the
image CAPTCHA (answer exposed by a test-only endpoint), the "no result" and result-table
pages, the WAF block page, and fault injection. Raw numbers: `poc/loadtest-results.json`.
Reproduce with `cd poc && npm run loadtest` (~3 minutes).

## 1. Setup

| Item | Value |
|---|---|
| Machine | Developer laptop, Windows 11, Node 24, Playwright 1.65 headless shell |
| Topology | Mock server, Playwright client and harness in **one** Node process; one Chromium process, one isolated context per lookup |
| Lookup | open session → fetch CAPTCHA answer → fill ID → submit → classify → close context |
| Mix | 50 % hits (2-row result table), 50 % no-hit |
| Ladder | 1, 5, 10, 25, 50 concurrent lookups, 3 waves each |
| Faults | 14 scenarios at concurrency 5 (timeout at 1) |

Because the mock shares the process with the client, these numbers are a **lower bound**
for a separated worker; they still show the shape of the curve.

## 2. Concurrency ladder

| Concurrency | Lookups | Success | p50 | p95 | p99 | Throughput | RSS (Node) | Leaked contexts |
|---|---|---|---|---|---|---|---|---|
| 1 | 3 | 100 % | 0.67 s | 1.56 s | 1.56 s | 1.0 /s | 155→169 MB | 0 |
| 5 | 15 | 100 % | 0.98 s | 1.13 s | 1.13 s | 4.5 /s | 169→200 MB | 0 |
| 10 | 30 | 100 % | 1.42 s | 1.74 s | 1.83 s | 5.7 /s | 200→205 MB | 0 |
| 25 | 75 | 100 % | 2.69 s | 4.32 s | 4.36 s | 6.7 /s | 205→259 MB | 0 |
| 50 | 150 | 100 % | 6.21 s | 7.68 s | 7.80 s | 6.6 /s | 259→315 MB | 0 |

Peak Node RSS 320 MB (Chromium is a separate process, not measured; expect roughly
60–120 MB per open context). Throughput plateaus at ~6.6 lookups/s from 25 concurrent on
this laptop; beyond that only latency grows. **Practical ceiling per Chromium on this
class of machine: ~25 concurrent contexts.** Queue waiting time is the difference between
p50 at the chosen level and p50 at 1 (e.g. ~5.5 s at 50 concurrent).

## 3. Fault scenarios (status returned by the adapter)

| Scenario | Expected status | Result | Note |
|---|---|---|---|
| Upstream +3 s latency on every request | result statuses | 5/5 correct, p50 12.9 s | 4 round-trips per lookup (page, CAPTCHA, submit, re-issued CAPTCHA) |
| 429 + Retry-After on submit | ACCESS_RESTRICTED | 5/5 | adapter stops; no retry |
| 403 on submit | ACCESS_RESTRICTED | 5/5 | |
| 500 / 503 on submit | SOURCE_UNAVAILABLE | 5/5 each | |
| F5 block page (HTTP 200) on submit | ACCESS_RESTRICTED | 5/5 | detected by content |
| Malformed/truncated HTML on submit | UNKNOWN | 5/5 | never NO_RECORD_FOUND |
| Wrong CAPTCHA | CAPTCHA_INVALID | 5/5 | new image returned |
| Session expired before submit | INCOMPLETE_LOOKUP | 5/5 | |
| 429 / 503 / malformed on first page | SOURCE_UNAVAILABLE | 5/5 each, ~20 s | 20 s form-selector wait; could be cut to ~5 s by checking status first |
| Block page on first page | ACCESS_RESTRICTED | 5/5, 0.4 s | |
| Upstream never responds | SOURCE_UNAVAILABLE | 1/1, 36 s | 12 s × 3 attempts, as designed |

No fault produced a false NO_RECORD_FOUND and no fault leaked a context.

## 4. Bug found by the test

`openSession` leaked a BrowserContext whenever the first page arrived but the lookup form
did not (429/503/truncated page): the error propagated before any handle was returned, so
nothing could close the context. Fixed (try/catch closes the context, error re-thrown as
`SOURCE_UNAVAILABLE`). This would have been a slow memory leak in production during the
portal's degraded stretches — exactly the condition observed live today.

## 5. Not covered

- Browser crash recovery (Chromium killed mid-lookup); CAPTCHA *expiry* on the real
  portal; concurrency on the live portal; CPU utilisation (not sampled).
- Multi-process worker (mock on another host) — expected to raise the ceiling.

## 6. Safe operating capacity (application side)

| Deployment | Concurrent lookups | Sustained throughput | Comment |
|---|---|---|---|
| 1 worker, 2 vCPU / 4 GB | 10–15 | ~4–5 /s | keeps p95 < 2 s on the mock; real portal adds 1–25 s of its own |
| 1 worker, 4 vCPU / 8 GB | 25 | ~6–7 /s | measured ceiling on the laptop |
| N workers | N × above | | scale horizontally; sessions are sticky to a worker |

Since a human solves a CAPTCHA every lookup (≈15–60 s of think time), 25 concurrent
*contexts* corresponds to roughly 25–50 concurrent *users*, far above what the official
portal should receive from one source. The binding constraint is the portal's permitted
rate, not the application.
