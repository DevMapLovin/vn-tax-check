# Feasibility report — Vietnam Tax & Exit Suspension Checker

Date: 2026-12-03 · Scope: Phases 1–6 of the project brief, one day of investigation,
one working PoC · Companion documents: `official-data-sources.md`,
`portal-technical-analysis.md`, `automation-compatibility.md`, `geographic-availability.md`,
`legal-and-privacy.md`, `load-test-report.md`, `../architecture/proposed-architecture.md`,
`../architecture/cost-estimation.md`.

## Recommendation: **CONDITIONAL GO**

Build the MVP on the demonstrated path (Playwright worker, human-solved CAPTCHA, three
official sources, nothing stored), subject to three conditions before public launch:

1. **Legal clearance** of the Decree 13 / PDP Law position (consent, impact-assessment
   filing, worker location, characterisation of automated-but-human-in-the-loop use of
   the government forms).
2. **One week of hourly availability probes** from Vietnam and 3–4 overseas regions to
   measure the stall rate, choose the worker's region, and set honest load-time
   expectations.
3. **A captured positive result page** from the tax portal (hit rows and pagination) so the
   result model can distinguish suspension / extension / cancellation before any user
   sees a "hit".

None of the three is a technical blocker; all three are cheap relative to the build.

## 1. What was actually tested

| Area | Done |
|---|---|
| Portal inspection (Phase 1) | All four tax-portal tabs and the registry inspected in a real browser and with curl: fields, forms, cookies, CAPTCHA, WAF, headers, robots, terms. |
| Browser automation PoC (Phase 2) | Playwright + TypeScript adapters for nt/xc, nt/se and the registry role search; CAPTCHA handed to the user; isolated context per lookup; screenshot of the official page; typed statuses; local demo UI (icons per document, results stacked, print view). |
| Live lookups | ~30 user-run lookups with the owner's own identifiers across the three sources, repeatedly compared with the official sites. |
| Overseas access (Phase 3) | curl probes from AWS Virginia, Montreal, Sydney, Singapore, Frankfurt (2 attempts per URL, plus a 75 s re-test for the two failing regions). |
| Live automation tolerance (Phase 4, live part) | Bounded, sequential, ~70 requests to gdt.gov.vn and ~15 to the registry over one afternoon; never more than 2 concurrent contexts. |
| Application-side load (Phase 4, mock part) | Local mock portal; 1/5/10/25/50 concurrent; 14 fault scenarios; context-leak check. |
| Normalisation (Phase 5) | Statuses implemented and exercised for every no-hit and error path; hit path exercised only on the registry. |
| Architecture and cost (Phase 6) | Written from measurements. |

## 2. What was confirmed

- **No API exists; the forms are automatable.** Server-rendered WebSphere forms (tax)
  and an ASP.NET AJAX form (registry), no CSRF tokens, image CAPTCHA keyed by a uuid on
  the tax portal, no CAPTCHA on the registry's free search.
- **Headless Playwright is accepted** by both portals with default fingerprint; no block
  page, 403, 429 or CAPTCHA escalation in a day of bounded use.
- **Results are correct.** Every tool result that reached a page matched the official
  site: no-hit on both tax portals for two identifiers; 2 registry rows by CCCD, 0 by
  CMND, 4 by name, identical to the owner's manual search.
- **The CAPTCHA round-trip works for humans**: 130×50 PNG, typed correctly every time
  after the first wrong attempt; wrong code rejected instantly with a new image, no cooldown.
- **Isolation holds**: one context per lookup, 0 leaked contexts across ~300 mock lookups
  including every fault path (after fixing one leak the test found).
- **Application capacity is not the constraint**: 100 % success at 50 concurrent on a
  laptop; ~25 concurrent contexts per Chromium is the practical ceiling.
- **Both portals are reachable from every region tested** (Vietnam, US East, Canada,
  Australia, Singapore, Germany). No geographic restriction was observed; the tax
  portal's intermittent stalls hit all regions alike.
- **The tax portal is itself unreliable**: 13–45 s first-request stalls in stretches,
  reproduced with curl; mitigated with 12 s × 3 fresh-context retries.

## 3. What remains unverified

- A positive hit on the tax portal through the adapter (rows, column names, pagination,
  document-type semantics). Seen once (20 rows) but lost before capture.
- The wrong-CAPTCHA wording; CAPTCHA expiry time.
- Behaviour above 2 concurrent sessions on the live portal; any daily quota.
- How residential overseas ISPs fare (only cloud vantage points were used), and the
  stall rate over more than one day.
- The registry's "not a robot" trigger (seen once by the owner; detection implemented,
  automation not attempted).
- nt/cc and nt/cd (enforcement decisions) submit path and the personal tax-code lookup
  site (behind the same WAF; rejected a bare curl UA).

## 4. Evidence of access restrictions

| Observation | Assessment |
|---|---|
| F5 WAF cookies; "Request Rejected" page when a session cookie was reused with a different UA, and for a bare `Mozilla/5.0` UA on `tracuunnt` | Fingerprint/UA consistency is enforced per session. Not triggered by normal browser use. |
| HTTP-level silence from AWS Singapore/Frankfurt in one window, full service 6 min later | Portal degradation, not a regional hold (geographic doc §1.1). |
| robots.txt | Only `coccocbot` disallowed. |
| Terms of use | None published; attribution requested. |

No explicit prohibition of automated access was found; no permission either.

## 5. Expected lookup reliability

Per lookup, from Vietnam, during a normal period: ~95 % first-try success in < 3 s plus
the user's CAPTCHA time. During the portal's degraded stretches (several hours today):
~70 % first-try, ~90 % within the 36 s retry budget. Registry: ~100 %, 2–4 s.
A full three-source check therefore completes for roughly 9 of 10 users in one sitting,
and the remaining users see an honest "source slow, try again" state, never a false
"no record".

## 6. CAPTCHA-related UX limitations

- One CAPTCHA per tax-portal lookup; a user checking an old CMND and a new CCCD on both
  tax portals solves four. The registry adds none.
- Image is legible but distorted; expect 10–20 % wrong entries on first try.
- Session TTL of 3 min is comfortable; a user who walks away must restart that lookup.
- A third-party "not a robot" widget cannot be relayed; the product links out.

## 7. Infrastructure requirements

One long-lived browser worker (Docker, Playwright, 2–4 vCPU, 4–8 GB), a web front end
and a small API, TLS, monitoring without payloads, a mock portal for CI. No database, no
queue at MVP scale. Worker location per the availability probes (Vietnam likely).

## 8. Costs

| Monthly lookups | Infra / month | Cost per successful lookup |
|---|---|---|
| 100 | ≈ $25 | ≈ $0.25 |
| 1,000 | ≈ $25 | ≈ $0.025 |
| 10,000 | ≈ $55 | ≈ $0.006 |
| 100,000 | ≈ $125 | ≈ $0.001 |

Plus one-off legal review ($1.5–4k) and 3–5 engineer-weeks to productise. Detail in
`cost-estimation.md`.

## 9. Legal and operational blockers

- **Legal (must clear):** Decree 13 / PDP Law filing and consent; cross-border processing
  if the worker is abroad; the legal characterisation of automated use of the forms.
- **Operational (must accept):** the adapter breaks whenever the portal changes; the
  portal's availability is outside our control; a silent hold from some networks may
  appear or disappear without notice. Monitoring and a maintenance budget are part of
  the product, not optional.
- **Not a blocker:** CAPTCHA (human-solved by design), application capacity, cost.

## 10. Recommended next steps (in order)

1. Start the hourly multi-region probe (reuse the curl script) and let it run a week.
2. Obtain one real positive page: either a volunteer with a known notice, or the public
   browse-by-office search (the portal allows it) — then finish the result model.
3. Legal review brief = `legal-and-privacy.md` §5.
4. Productise: Next.js front end from `poc/src/ui.html`, worker from the adapters,
   circuit breaker and rate limits from `proposed-architecture.md` §4, CI on the mock.
5. Private beta with 20–50 overseas Vietnamese users from different countries; collect
   load time and CAPTCHA retry rates; no identifiers collected.
6. Write to the Tax Department describing the tool and asking for an official channel.

## 11. Decision summary

| Question in the brief | Answer |
|---|---|
| Can a third-party lookup be built on browser automation? | Yes, demonstrated end to end on three official sources. |
| Is an official API a dependency? | No; none exists; the forms suffice. |
| Do the portals tolerate legitimate automated lookups? | Yes at human rates; untested beyond. |
| Can overseas users reach the portals? | Yes, from all six regions tested; the only obstacle is the portal's own intermittent stalls, which affect Vietnam too. |
| Is the application scalable and isolated? | Yes; measured. |
| Blockers? | Legal clearance and result-model completion; neither technical. |

**CONDITIONAL GO.**
