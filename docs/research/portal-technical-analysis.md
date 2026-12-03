# Portal technical analysis (Phase 1) — observed 2026-12-03

Scope: live inspection of the Tax Department's four public lookup tabs under
`https://gdt.gov.vn/wps/portal/Home/nt/*` from a real browser and from curl, plus one
headless Playwright smoke run. No identifiers were submitted by the investigator; one
error-path POST was sent with empty fields and a deliberately wrong CAPTCHA.
Everything below is observed unless marked *hypothesis*.

## 1. Sources confirmed operational

| Tab | URL | Form id | Hidden type field | Identifies by |
|---|---|---|---|---|
| Exit suspension (tạm hoãn / gia hạn / hủy bỏ) | `/wps/portal/Home/nt/xc` | `frm_dngtgt` | `loaiTbThxc=01` | org tax code, org name, personal tax code, personal name, **ID document number (CMT/CCCD/passport)**, notice-date range, tax office |
| Advance notice (sẽ tạm hoãn) | `/wps/portal/Home/nt/se` | `frm_dngtgt` | `loaiTbThxc=00` | same fields as above |
| Enforcement decision (QĐ cưỡng chế nợ thuế) | `/wps/portal/Home/nt/cc` | `frm_dlt` | `loaiQd=1` | tax code, name, decision no./date, measure, validity, status. **No ID-document field** |
| Termination of enforcement | `/wps/portal/Home/nt/cd` | `frm_dlt` | `loaiQd=2` | as cc + termination decision no./date. **No ID-document field** |

Separate site `tracuunnt.gdt.gov.vn/tcnnt/mstcn.jsp` (tax code by CCCD) is behind the
same F5 WAF and rejected a bare `Mozilla/5.0` client; not yet inspected further.

Field names (xc/se): `cqt` (select, 63 tax offices, value "" = all), `tin`, `tenTin`,
`tinCn`, `tenTinCn`, `giayTo`, `ngayThTuStr`, `ngayThDenStr` (dd/mm/yyyy), `captcha`,
hidden `cmd=search`, hidden `pageNumber`. One `giayTo` field covers CMND, CCCD and
passport — there is no document-type selector. Inputs have no `maxlength`; a JS helper
only soft-checks tax-code length (10 or 14). Match semantics (exact vs partial, diacritics)
are **unverified** because no lookup was submitted.

## 2. Platform and submission mechanism

- IBM WebSphere Portal (`/wps/portal`, Dojo 1.4.3, jQuery 1.4.2), custom portlet `PA_CKTT`.
- Fully server-rendered. Submission is a classic `POST` of `frm_dngtgt` to a long
  WebSphere navigational-state URL (`/wps/portal/Home/nt/xc/!ut/p/z1/…/p0/IZ7_…=CZ6_…=MErender_type!render_nnt_xc==/`)
  set by inline `search()`; the result re-renders the same page. Pagination = same POST with
  `pageNumber` set (`goToPage(n)`). The nav-state URL is embedded in the page and should be
  read from the page per session, not hard-coded.
- No AJAX/JSON endpoint. No CSRF token in the form. JavaScript is only needed to set the
  action URL; the form is present in HTML served to curl.
- Response headers: `Cache-Control: no-store`, `X-Frame-Options: DENY` (cannot be iframed),
  HSTS, `Vary: Cookie,User-Agent`.
- Analytics: Google Analytics + `f-emc.ngsp.gov.vn` government tracking script.
- Page load from Vietnam: TTFB ~0.2 s, full load ~1 s (browser); headless Playwright
  0.65–3.9 s.

## 3. Session, cookies, WAF

- Cookies: `JSESSIONID` (HttpOnly, WebSphere), `SCOUTER` (APM), `TS01fb4216` and
  `TSc1f45b5b027` — these are **F5 BIG-IP ASM / Advanced WAF** cookies.
- Confirmed WAF behaviour: fetching `captcha.png` with a session cookie jar but a different
  `User-Agent` than the one that created the session returned an F5 block page
  (`Request Rejected … support ID`) with HTTP 200 and `text/html`. A bare `Mozilla/5.0`
  UA was also rejected on `tracuunnt`. A full desktop Chrome UA was accepted on every
  request. *Hypothesis:* ASM binds the TS cookie to the UA/fingerprint and has a UA
  blacklist; a further probe of this was declined by the session's permission policy.
- No JavaScript bot-defense challenge (`TSPD_101`) was injected on GET.
- `robots.txt` disallows only `coccocbot`. No terms-of-use page was found; the footer asks
  that `gdt.gov.vn` be cited when republishing information.
- Headless Playwright Chromium (default UA, `vi-VN` locale), 2 rounds × 2 portals,
  sequential with 2 s spacing: 4/4 HTTP 200 with form + CAPTCHA, no block page.

## 4. CAPTCHA

- Self-hosted image: `GET /wps/PA_CKTT/captcha.png?id=<uuid>` — 130×50 PNG, 5–6 distorted
  alphanumerics, lifecycle tied to the uuid printed in the page. No reCAPTCHA/hCaptcha/
  Turnstile. A new uuid/image is issued on every page render, including after a wrong
  answer. Required on every search (label `Mã xác nhận*`). Expiry time: **unverified**.
- Error-path POST (empty fields, wrong CAPTCHA): HTTP 200, page re-rendered with a fresh
  CAPTCHA; the exact user-visible error string was not captured (probe declined).
  The adapter therefore treats "form re-rendered, no result table" as `CAPTCHA_INVALID`
  only when a CAPTCHA-related message is detected, otherwise `UNKNOWN`. **Needs one real
  wrong-CAPTCHA submission by the user to pin down the string.**

## 5. Not yet observed

- Result table markup, column names, "no data" message, multi-page results.
- Rate limiting / 429 / `Retry-After`; cooldowns. Nothing was triggered by ~15 requests.
- Access from outside Vietnam (this machine is in UTC+7 / Vietnam; all results above are
  domestic). Phase 3 cannot be answered from here.
- Whether `giayTo` matches exactly or by prefix; whether a 9-digit CMND still matches
  notices issued against the holder's later 12-digit CCCD (likely not — a product must
  search each number the user has held).

## 6. Live lookup results (user-run, 2026-12-03 06:33–06:38 UTC)

- 18 submitted lookups across 6 sessions on xc and se, by the user, in the PoC UI,
  about one every 7–10 s. Every submit returned HTTP 200 in 0.25–1.2 s. **No block page,
  no 403/429, no CAPTCHA escalation.** One submit timed out at 30 s (INCOMPLETE_LOOKUP),
  the next session worked normally: treat as ordinary upstream instability.
- The portal's empty-result message is `Không tìm thấy kết quả phù hợp!`, rendered inside
  the form area right after the `Mã xác nhận*` label. The first parser version matched the
  label + "Không…" as a CAPTCHA error; fixed in `classifyResultText()` with tests. All 18
  lookups were in fact **NO_RECORD_FOUND**. The wrong-CAPTCHA wording is still unobserved.
- CAPTCHA was accepted every time the user typed it, so the 130×50 image is legible enough
  for a human round-trip of ~5–10 s.

## 7. Business registration — individual-role search (new source)

`https://dichvuthongtin.dkkd.gov.vn/inf/Forms/Products/ProductCatalog.aspx?h=1018a`
("Vai trò của cá nhân", Ministry of Finance, National Business Registration Portal).

- Public filter form, **no CAPTCHA, no login** for the search. Fields: document type
  (select: e-ID, Căn cước, CCCD, CMND, VN passport, foreign passport, …), document number,
  issuing place, full name, gender, date-of-birth range, enterprise code, enterprise name.
- ASP.NET WebForms: single POST with `__VIEWSTATE`, `__EVENTTARGET`, `ctl00$nonceKeyFld`
  (36-char nonce), `ctl00$hdParameter`; search button `ctl00$C$UC_PERS_LIST1$BtnFilter`.
  Session cookie `BPC` (nginx front). Plain curl was bounced through a 307 redirect loop
  until the cookie was set; a real browser loads it fine.
- The home page states the *report* on an individual's roles is a paid product; whether
  the free filter already lists matching enterprises is **unverified** (needs one user-run
  search). A 500 error was logged for one sub-resource on load.
- No terms of use found; copyright footer only. Robots.txt absent.

### 7.1 Registry navigation (observed 2026-12-03)
- `ProductCatalog.aspx?h=…` is session-bound: a fresh context opening it directly is
  redirected (HTTP 200) to `default.aspx`. Entering via the home page and clicking
  "Vai trò của cá nhân" (ASP.NET `__doPostBack`) yields a new `h=` token and the filter form.
  The adapter now does this; the first version timed out here twice (22 s each).
- User-run lookups via the new UI (CMND, 9-digit): xc and se both NO_RECORD_FOUND
  (~1 s each, HTTP 200), two rounds, no blocking.

### 7.2 Registry search, end to end (user-run, 2026-12-03 06:56 UTC)
- CCCD (12-digit) via the fixed adapter: HTTP 200, `NO_ROLE_FOUND`, `Tổng cộng: 0`, 2.4 s
  total including home page + product link + filter postback. No CAPTCHA, no block.
- The empty-state label (`#LblListEmptyDataText`) is present both before a search and
  after a no-hit search, so the adapter now also requires a POST to be observed and the
  document number to be echoed back in the filter field before reporting NO_ROLE_FOUND;
  otherwise UNKNOWN. Hit-row columns remain unobserved (no positive case yet).
- Not yet run: the same search under the 9-digit CMND type and under "Căn cước".
- 06:58 UTC: same search under the 9-digit CMND type (option value 3), with the hardened
  guard active: HTTP 200, POST observed, number echoed back, `NO_ROLE_FOUND`, 3.4 s.
  Registry adapter is now confirmed for both CCCD and CMND types.

## 8. Status of evidence after day 1

| Source | Load | Submit | No-hit case | Hit case | Blocking seen |
|---|---|---|---|---|---|
| nt/xc | ✔ headless | ✔ user, CAPTCHA | ✔ `Không tìm thấy kết quả phù hợp!` | ✘ unobserved | none in ~25 submits |
| nt/se | ✔ headless | ✔ user, CAPTCHA | ✔ same | ✘ unobserved | none |
| registry roles | ✔ via home + link | ✔ no CAPTCHA | ✔ empty-state + total 0 | ✘ unobserved | none |
| nt/cc, nt/cd | ✔ (form only) | ✘ | ✘ | ✘ | – |

Cheapest way to observe real hit rows without any personal identifier: xc/se accept a
search by tax office + notice-date range alone, which returns the public list for that
office. One such search (user solves the CAPTCHA) would give the parser real column
headers and row structure.

### 7.3 Registry: what the free filter returns (observed in the user's own browser tab, 2026-12-03)
- The free filter **does** return matching person rows. Columns: `Loại Giấy chứng thực cá nhân`,
  `Số Giấy chứng thực cá nhân`, `Họ và tên`, `Giới tính`, `Ngày sinh` (yyyy-mm-dd), with a
  checkbox per row and `Tổng cộng: N`. A number can appear more than once (one row with a
  document type, one without).
- Selecting a row offers the paid product "Vai trò của cá nhân" (product code 08:00):
  list of enterprises the person founded or managed in the last 3 years and their role.
  Fee **150,000 VND**, requires an account and the cart/payment flow. The PoC reads only
  the free table and links out for the rest.
- **Possible false negative in the first adapter version:** the user's manual search for
  the same CCCD returned 2 rows, while the adapter (document-type filter set to 17) returned
  0. Suspected cause: the ASP.NET postback resets the type dropdown or the type filter is
  stricter than expected. Adapter now defaults to number-only search, echoes back both the
  number and the type after the postback, and reports UNKNOWN on any mismatch. Needs a rerun.
- The user reported an "I'm not a robot" verification on the registry site during manual
  use (exact trigger not captured: not present on the product page afterwards). Both
  adapters now detect reCAPTCHA / hCaptcha / Turnstile / "not a robot" text and return
  `CHALLENGE_REQUIRED` instead of a timeout; such a challenge cannot be relayed as an image
  and must send the user to the official link.

### 7.4 Registry false negative: root cause (2026-12-03 07:20 UTC)
- The "Vai trò của cá nhân" filter is an **ASP.NET AJAX partial postback** (ScriptManager /
  UpdatePanel): the POST returns HTTP 200 with a panel delta, there is no navigation, the
  URL and the `nonceKeyFld` stay the same, and the grid is patched in place after the
  response is consumed. The adapter had read the DOM as soon as the response arrived,
  which still showed the pre-submit empty-state label → false `NO_ROLE_FOUND`. This is why
  the owner's manual search found rows and the tool did not (three times).
- Fix: hook `Sys.WebForms.PageRequestManager.getInstance().add_endRequest` before clicking
  and wait for it; fall back to network-idle + 750 ms if the ScriptManager is absent.
- Verified with the real adapter code path and a synthetic all-zeros value: 2.6 s,
  `ROLE_CANDIDATES_FOUND`, `Tổng cộng: 1`. Observed grid columns:
  `[checkbox]`, `Loại Giấy chứng thực cá nhân`, `Số Giấy chứng thực cá nhân`, `Họ và tên`,
  `Giới tính`, `Ngày sinh`. (A placeholder number matching a real row is itself a data-
  quality warning for this registry: matches must always be shown for human comparison.)
- Lesson for all adapters: never classify a page until the specific update mechanism of
  that portal (navigation vs partial postback) has been observed and awaited.

### Browse mode (card D) simplified
- Per owner decision: browse always uses "Tất cả" tax offices and no date range; the
  official site does not require an issue date. The first browse submit on nt/se with
  criteria returned `Không tìm thấy kết quả phù hợp!`; whether a criteria-less browse
  returns the full public list is still to be observed.

### 7.5 Registry confirmed against the official site (user-run, 2026-12-03 07:21 UTC)
- After the partial-postback fix, the tool's CCCD search returned `ROLE_CANDIDATES_FOUND`,
  `Tổng cộng: 2`, with the same two rows (same name, gender, birth date) the owner saw on
  the official page. Two earlier `NO_ROLE_FOUND` results at 07:19 in the same server run
  cannot be attributed (the page was reloaded; the per-number blocks were lost).
- The official filter also matches by **name alone** (owner's manual search: 4 rows for
  the same person: two under the CCCD, one with no document, one under a passport). So a
  person can appear several times with different or missing document numbers; a complete
  check must search by every number *and* by name, and the user must compare rows.
- Tool now supports name-only registry search and keeps finished result blocks in
  `sessionStorage` so a reload or print does not lose them.

### 8.1 First positive result rows on the exit-suspension portal (browse mode)
- 07:21:57 UTC, nt/xc, all tax offices, no criteria, user-solved CAPTCHA: HTTP 200,
  `RECORDS_FOUND`, 20 rows on page 1, 1.6 s. Column headers were not captured because the
  page was reloaded before they could be read; rerun needed. The page size of 20 and the
  presence of pagination links are the next things to record.

### 7.6 Registry adapter confirmed against the official site, all modes (user-run, 07:26 UTC)
| Search | Tool | Official site (owner's screenshots) |
|---|---|---|
| CCCD, number only | 2 rows, `Tổng cộng: 2` | 2 rows |
| CMND 9-digit | 0 rows | (not run manually) |
| Name only | 4 rows, `Tổng cộng: 4` | 4 rows |
Rows carry: document type (may be blank), number (may be blank), full name (upper-case),
gender, birth date `yyyy.mm.dd`. The same person appears under several document records
and once with no document at all, so **the registry's identity key is the person record,
not the document number**; a number-only search can miss roles recorded under another
document. Name search is therefore a required part of the check, with human comparison.

### 4.1 Wrong-CAPTCHA behaviour on nt/xc (user-run, 07:25 UTC)
- A wrong code returned HTTP 200 in 205 ms with the form re-rendered and a new CAPTCHA;
  the adapter's explicit-phrase matcher classified it `CAPTCHA_INVALID`, the UI swapped the
  image in place, and the retry 7 s later succeeded (`NO_RECORD_FOUND`, 949 ms). The exact
  message text is now logged server-side for the next occurrence.
- The wrong code was rejected without any cooldown or escalation.

### 2.1 Upstream instability sample
- 07:26:39 UTC: `GET nt/se` did not reach DOMContentLoaded within 45 s in a fresh headless
  context, while nt/xc and the registry answered normally seconds before. Surfaced as
  `INCOMPLETE_LOOKUP` with a retry hint. Second such event today (first: a 30 s submit
  timeout at 06:34). Treat as ordinary instability; the product needs an automatic retry
  with back-off and a visible "source slow" state rather than a failure.

### 2.2 First-request stall on gdt.gov.vn: diagnosed (2026-12-03 07:30–07:40 UTC)
Symptom: `page.goto nt/se` hitting the 45 s timeout three times in a row for the owner,
and two 30 s timeouts in a scripted test, while the same URL answered curl in 0.2 s.
Measurements (sequential, ~12 requests):
| Client | 1st request | 2nd request |
|---|---|---|
| curl, HTTP/1.1, desktop Chrome UA | **19.65 s** | 0.21 s |
| curl, HTTP/1.1, `HeadlessChrome` UA | 0.17 s | 0.18 s |
| Playwright headless shell, fresh context | **timeout 30 s** | 0.39 s |
| Playwright headless shell, `--disable-http2` | **timeout 30 s** | 0.41 s |
| Request-level trace of a slow load | main document 13.3 s, then `cktt.css` 9.3 s; no third-party request involved | |
Conclusion: not a bot restriction (curl reproduces it, HeadlessChrome UA is fast), not
HTTP/2, not analytics scripts. The **first request of a new session** is intermittently
served in 13–45 s; retries from a new session are fast. Consistent with one slow member of
the WebSphere cluster behind the F5 (JSESSIONID carries a clone id, so a session sticks to
the member it was created on). Mitigation implemented: 12 s per-attempt timeout, up to 3
attempts, each from a fresh context (new connection + session), and attempts reported to
the UI. Product implication: budget ~25–40 s worst case for "opening the official portal"
and show progress, rather than a 45 s silent wait.
Side note: `chromium.launch({ channel: "chromium" })` (new headless) could not spawn on
this machine (`spawn UNKNOWN`); untested, not needed.
**Correction after re-test (07:45 UTC):** with the 12 s × 3 retry in place, a 2-round
smoke test loaded 4/4 portals, but 3 of the 4 took 23–25 s (two stalled attempts, third
fine) and only 1 answered in <1 s. So a fresh session does not reliably escape the stall;
the portal is in a degraded stretch where most first requests take >12 s and the retry
mainly converts a 45 s failure into a ~25 s success. Keep the retry, but treat 25–40 s
opening time as the realistic worst case for product UX, and record the stall rate over
several days before setting SLOs. All lookups that did get a page still returned correct
results; no block page, 403 or 429 was seen at any point today (~60 requests).

## 9. End-of-day-1 result matrix (owner's own identifiers, user-run through the PoC UI)

| Source | CCCD 12-digit | CMND 9-digit | Name |
|---|---|---|---|
| nt/xc exit suspension | NO_RECORD_FOUND | NO_RECORD_FOUND | n/a |
| nt/se advance notice | NO_RECORD_FOUND (07:30) | NO_RECORD_FOUND (07:41, after 3 timeouts at 07:31–07:39) | n/a |
| Registry individual roles | 2 person rows (owner's own company) | 0 rows | 4 person rows |

Every result that reached a page agreed with the official site where the owner compared
manually. All failures today were upstream timeouts, none were blocks. The retry logic
(12 s × 3, fresh context) was in place for the final successful nt/se run (1 attempt, 1.8 s).
Still unobserved: a positive hit row on nt/xc or nt/se (column layout), pagination, the
wrong-CAPTCHA wording, the registry's "not a robot" trigger, and any access from abroad.

## 10. Stateless (serverless) replay confirmed on the live portal (2026-12-03 ~09:00 UTC)
- Context A loaded nt/xc (needed 18 attempts × 12 s during a degraded stretch), captured
  cookies, the `search()` action URL and the CAPTCHA uuid, then closed. Context B (new
  browser context, same UA, cookies restored) POSTed the form directly: **HTTP 200, form
  re-rendered, new CAPTCHA issued, no WAF block**. The CAPTCHA/session binding is therefore
  server-side (JSESSIONID + TS cookies), not tied to the browser process. This is what
  makes a two-invocation serverless flow possible (`poc/src/stateless.ts`).
- Caveat: both contexts shared one egress IP. Whether the F5 layer also binds the TS
  cookie to the client IP is unknown; on Vercel the two invocations may egress from
  different IPs in the same region. First production lookups will show it (expect
  ACCESS_RESTRICTED or CAPTCHA_INVALID if so).
- **Wrong-CAPTCHA wording captured:** `Mã xác nhận không hợp lệ!` rendered right after the
  `Mã xác nhận*` label, with a fresh CAPTCHA. Already matched by `classifyResultText`.
