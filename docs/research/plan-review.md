# Plan review — Vietnam Tax & Exit Suspension Checker (2026-12-03)

Verdict after Phase 1 + a headless smoke test: **CONDITIONAL GO for the PoC**. The
technical path the plan assumes (Playwright + human-in-the-loop CAPTCHA) is confirmed to
work mechanically from Vietnam. The open risks are the F5 WAF's tolerance of repeated
server-side sessions, the overseas-access hypothesis, and legal footing. Details in
`portal-technical-analysis.md`.

## What the plan gets right
- Research-first, no API assumption: correct — there is no API, only a server-rendered
  WebSphere form behind F5 ASM.
- Human-in-the-loop CAPTCHA: correct and unavoidable; the CAPTCHA is self-hosted and
  mandatory on every search.
- Keeping tax-debt, enforcement, advance notice, suspension, extension and cancellation
  distinct: correct. The portal itself separates them into 4 tabs and 2 forms.
- Isolated context per lookup, no persistence: feasible; one context ≈ one JSESSIONID +
  TS cookie pair, which is exactly what the WAF expects.

## Corrections and gaps
1. **One field, three document types.** xc/se have a single `giayTo` field for CMND, CCCD
   and passport; no type selector exists. The UI can still ask the type (for validation),
   but the adapter sends the raw string. A person who held a 9-digit CMND and now a CCCD
   must be searched under *both* numbers (and ideally tax code). Plan Phase 2 should say so.
2. **Enforcement tabs (cc/cd) cannot be searched by ID document**, only by tax code. The
   consolidated result therefore needs the personal tax code (user-supplied, or obtained
   from `tracuunnt.gdt.gov.vn`, which has its own CAPTCHA). Budget two CAPTCHAs per full
   check, or scope MVP to xc + se only.
3. **WAF fingerprint binding.** The F5 layer rejected a cookie reused with a different UA.
   The worker must keep UA/headers identical within a session and must *not* reuse cookies
   across contexts. Expect the WAF, not the app, to be the first rate limiter; Phase 4 must
   watch for the `Request Rejected` HTML page (served with HTTP 200), not just 403/429.
4. **Phase 3 cannot be run from this machine** (it is in Vietnam). It needs cloud probes
   in SG/US/CA/AU/EU. Until then, "overseas users cannot reach the portal" is unvalidated.
5. **Pagination and result semantics are unobserved.** Status mapping (notice vs extension
   vs cancellation) must come from real rows; do not design the typed model before one
   real result page is captured and sanitized as a fixture.
6. **Phase 4 "small, bounded" test should be defined numerically** now: e.g. ≤ 20 sessions
   per hour from one IP, sequential, stop on first block page. Anything larger needs the
   operator's consent.
7. **Legal**: no terms-of-use page exists; the footer only requires source attribution.
   Vietnam's PDPD (Decree 13/2023) and the 2025 Personal Data Protection Law treat ID
   numbers as personal data; a self-lookup tool that stores nothing is the low-risk design.
   Running the browser worker *outside* Vietnam may itself be the item needing legal review
   (cross-border processing of Vietnamese citizens' data).
8. **Serverless is out**, as the plan suspects: sessions must live ≥ 1–3 min for the
   CAPTCHA round-trip; a long-lived browser worker (Docker, 1 Chromium, N contexts) fits.

## PoC delivered in this repo
- `poc/src/adapter.ts` — Playwright adapter: isolated context, CAPTCHA capture, submit,
  block-page/5xx/403/429 detection, coarse result parsing, no tracing.
- `poc/src/server.ts` + UI at `http://localhost:3210` — you enter ID + CAPTCHA; nothing
  logged but status and timing.
- `poc/src/smoke.ts` — sequential headless compatibility check (`ROUNDS=n npm run smoke`).

## Immediate next steps
1. You run 3–5 real lookups in the PoC UI (xc, then se; wrong CAPTCHA once on purpose).
   I capture the result/error markup as sanitized fixtures and finish the parser + typed
   model.
2. Decide MVP scope: xc + se only, or include tax-code lookups (second CAPTCHA).
3. Run the Phase 3 probe from cloud regions before building anything user-facing.

## Addendum 2026-12-03 (after live lookups and the CMND-collision case)

- Live lookups by the user: 18 submits, zero blocks, all NO_RECORD_FOUND on xc and se.
  The "CAPTCHA invalid" seen in the UI was a parser bug (now fixed and tested), not the
  portal rejecting a correct CAPTCHA.
- The exit-suspension portals search by document number, so a notice issued against a
  company whose registry file carries your CMND *should* appear there. The documented
  collision case shows the person's friends searched by tax code only and missed it.
- Add a third source: the registry's individual-role search (section 7 of the technical
  analysis). It has no CAPTCHA, which makes it the cheapest check and the one that reveals
  *why* a notice exists (an enterprise you never joined). Old 9-digit CMND numbers are
  reused across people, so any hit must be shown with the enterprise, representative
  name and DOB for the user to compare, and classified as "needs verification", never as
  a confirmed link.
- Recommended MVP flow: (1) registry role search per document number (free, no CAPTCHA);
  (2) xc + se by each document number and tax code (one CAPTCHA each); (3) if (1) names an
  enterprise, cc/cd by that enterprise's tax code. New display state:
  "Có doanh nghiệp đăng ký với số giấy tờ của bạn — cần xác minh".

### Registry adapter added (2026-12-03)
- `poc/src/registry.ts`: Playwright adapter for the individual-role filter. Isolated
  context per lookup, selects the document type (CCCD=17, Căn cước=18, CMND=3, passport=4,
  e-ID=99), fills the number (+ optional name), submits `BtnFilter`, reads
  `#ctl00_C_UC_PERS_LIST1_CtlList`. Statuses: NO_ROLE_FOUND (empty-state span present),
  ROLE_CANDIDATES_FOUND (header + rows; identity *not* confirmed), plus the usual
  restricted / unavailable / incomplete / unknown.
- Exposed as `POST /api/registry` and a new section "2b" in the PoC UI. No CAPTCHA step.
- Column names of a hit are still unobserved; the UI renders whatever the table returns.
  A search under the old 9-digit CMND is the most informative first test.

### Deployment note: where the browser worker runs (2026-12-03)
Open question from the owner: the worker may need a Vietnamese IP. Position:
1. Not yet established. Every test so far ran from Vietnam. Phase 3 (probe from SG/US/CA/
   AU/EU) must run before deciding; a plain `curl -I` + one headless load from each region
   is enough to tell geo-blocking from instability.
2. If the portals are geo-restricted, the compliant option is to host the **browser worker**
   on a Vietnamese cloud/VPS (Viettel IDC, VNPT Cloud, FPT Cloud, CMC Cloud, VNG Cloud,
   Bizfly). Only the worker needs to be there; the Next.js frontend and API can stay on any
   host and talk to the worker over a private channel. Hosting the processing of personal
   data inside Vietnam also simplifies the PDPD cross-border question.
3. Residential proxies, VPN chains or IP rotation are excluded by the plan's own rules
   (they are evasion, and they break the F5 session/fingerprint binding anyway).
4. Capacity: one small VN VPS (2 vCPU / 4 GB) runs one Chromium with ~5–10 concurrent
   contexts; that is far above the request rate the official portal should receive from
   a single source. Scale by region-pinned workers, not by IP tricks.
