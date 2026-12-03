# Geographic availability (Phase 3) — measured 2026-12-03, 07:55–08:05 UTC

Method: identical `curl` probes (desktop Chrome UA, 8 s connect timeout, 20 s total
timeout, cookie jar, then a CAPTCHA fetch with the session's cookies) run from Vercel
Sandbox VMs (AWS-backed) in five regions, two attempts per URL, plus a control fetch of
google.com. Vietnam figures are from the developer machine earlier the same day. A
second, longer-timeout run (75 s) was made from the two regions that failed. Browser-level
(Playwright) probes were **not** run from abroad; curl reproduces the stall behaviour
observed with the browser in Vietnam, so the transport layer is what matters here.

## 1. Results

| Region (egress ASN) | DNS | TCP+TLS | `gdt.gov.vn` nt/xc | nt/se | CAPTCHA PNG | Registry `dichvuthongtin.dkkd.gov.vn` | Control |
|---|---|---|---|---|---|---|---|
| Vietnam (home ISP) | ok | ok | 200 in 0.2 s (occasionally 13–45 s) | same | ok | 200, ~1 s | ok |
| US East, Virginia (AWS) | ok | ok (TLS 0.67 s) | 200 / 200 (TTFB 0.9 s, 2.2 s) | 200 / **200 after 19.5 s** | ok ×4 | 200, TTFB 1.5–1.6 s | ok |
| Canada, Montreal (AWS) | ok | ok | 200 / **200 after 19.8 s** | **timeout 20 s** / 200 (1.0 s) | ok ×3 | 200, TTFB 2.3–2.9 s | ok |
| Australia, Sydney (AWS) | ok | ok | 200 / 200 (0.95 s each) | **timeout 20 s** / 200 (1.5 s) | ok ×3 | 200, TTFB 1.3 s | ok |
| Singapore (AWS) | ok | ok (TLS 0.12 s) | **timeout 20 s ×2** | **timeout 20 s ×2** | n/a | 200, TTFB 2.3 s | ok |
| Germany, Frankfurt (AWS) | ok | ok (TLS 0.7–2.8 s) | **timeout 20 s ×2** | **timeout 20 s ×2** | n/a | 200, TTFB 1.2–2.7 s | ok |

Same IP (`103.9.200.37`) resolved everywhere; TCP and TLS handshakes completed in every
region, so there is **no DNS or network-level block**. Failures are HTTP-level silence
after a completed TLS handshake, i.e. the F5 front end accepts the connection and then
does not answer.

### 1.1 Re-test from Singapore and Frankfurt, 6 minutes later (75 s limit)

| Region | nt/xc #1 | nt/xc #2 | gdt.gov.vn home |
|---|---|---|---|
| Singapore (AWS) | 200, TTFB 0.29 s, form present | 200, TTFB 0.26 s, form present | 302, 0.19 s |
| Frankfurt (AWS) | 200, TTFB 1.30 s, form present | 200, TTFB 1.02 s, form present | 302, 0.98 s |

Both regions were fully served on every attempt. The earlier 4/4 silence from each was
therefore the portal's intermittent degraded state (which from Vietnam produced 13–45 s
stalls the same afternoon) coinciding with the probe window, **not** a source-based
hold. Across all six vantage points there is **no evidence of geographic restriction**
on either portal.

## 2. Interpretation

1. **The business-registration portal is reachable from every region tested**, at 1–3 s.
   Nothing suggests a geographic restriction there.
2. **The tax portal is reachable from North America and Australia**, with the *same*
   intermittent first-request stall (≈20 s on 1 of 4 attempts per region) seen from
   Vietnam. That is the portal's own behaviour, not a regional restriction.
3. **From AWS Singapore and AWS Frankfurt, the tax portal did not answer any request within
   20 s** in the first window (4 of 4 each) but answered every request in 0.3–1.3 s six
   minutes later (§1.1). The silence was the portal's degraded state, not a regional hold.
4. The hypothesis "overseas users cannot reliably access the portal" is **refuted as a
   geographic restriction** and **confirmed as an experience**: the portal's intermittent
   stalls hit every region, and a user abroad with a 20–30 s patience budget will see
   failures in the same windows a user in Vietnam does. The reported inability to use
   eTax Mobile from abroad was not tested (authenticated app, out of scope).

## 3. Consequences for the product

- Worker location is **not forced by access restrictions**; choose it on latency (Vietnam
  or Singapore are 0.2–0.3 s TTFB; Europe/North America 1–2 s) and on the cross-border
  data question (`legal-and-privacy.md`), which favours Vietnam. Decide after a week of
  hourly probes rather than one day.
- Because stalls are time-based, the retry budget (12 s × 3) and a visible "source slow"
  state matter more than region choice.
- Keep the probe script running from 3–4 regions as an operational monitor (status, TTFB,
  form presence, block page) so a change in the portal's stance is noticed within an hour.
- No circumvention: if a region is being held, the response is to host elsewhere, not to
  proxy.

## 4. Caveats

- One day, two attempts per URL per region: enough to show the pattern, not to estimate
  rates. The portal was in a visibly degraded state during the whole afternoon (Vietnam
  observations), which inflates all stall numbers.
- AWS egress ranges are not residential ranges. A hold on cloud IPs would not by itself
  mean overseas *people* are blocked.
- Browser-level success (form fill + CAPTCHA + submit) from abroad was not exercised; only
  page and CAPTCHA retrieval. Nothing seen suggests the submit step would differ.
