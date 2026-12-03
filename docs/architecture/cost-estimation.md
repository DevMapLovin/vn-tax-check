# Cost estimation (2026-12-03, list prices, USD, excl. VAT)

Assumptions from measurements: one lookup = 1 browser context for ~30–90 s (portal load
1–25 s + human CAPTCHA 15–60 s + submit 1 s), ~4 upstream requests, ~150 KB transfer,
~80 KB screenshot returned once. A "check" by one user = 2 tax-portal lookups + 1–2
registry lookups ≈ 3.5 lookups. Worker ceiling measured: ~25 concurrent contexts on 4 vCPU.

## 1. Fixed monthly infrastructure

| Item | Small (≤1,000 lookups/mo) | Medium (10,000) | Large (100,000) |
|---|---|---|---|
| Worker VM (Vietnam: Viettel IDC / VNPT / FPT / CMC, or Singapore if no geo-restriction) | 2 vCPU / 4 GB ≈ $15–25 | 4 vCPU / 8 GB ≈ $35–50 | 2 × 4 vCPU / 8 GB ≈ $70–100 |
| Web app + API | same VM ($0) | same VM ($0) | static host free tier + API on VM ($0–20) |
| Domain, TLS (Let's Encrypt), DNS | $1–2 | $1–2 | $1–2 |
| Monitoring / uptime (free tiers: Uptime Kuma self-hosted, Grafana Cloud free) | $0 | $0–10 | $10–30 |
| Backups / logs (no payloads; tiny) | $0 | $0–5 | $5–10 |
| **Total infra / month** | **≈ $20–30** | **≈ $40–70** | **≈ $90–160** |

Capacity check: 100,000 lookups/month ≈ 3,300/day ≈ peak maybe 600/hour ≈ 10/minute
≈ 10–15 concurrent contexts at 60–90 s each. One 4-vCPU worker suffices on throughput;
the second is for redundancy and for the portal's slow stretches, where contexts live
longer.

## 2. Variable costs

- Bandwidth: 100,000 × ~0.3 MB ≈ 30 GB/month → $0–5 on most VPS plans.
- Managed browser alternative (not recommended): typical $0.05–0.10 per browser-minute →
  1 min per lookup ≈ $5,000–10,000 per 100,000 lookups. This is why self-hosting wins.
- CAPTCHA solving services: **$0, not used, prohibited by design.**
- Registry paid report (150,000 VND ≈ $6): only if a user chooses to buy it themselves
  on the official site; not part of the product.

## 3. Cost per successful lookup

| Monthly volume | Infra / month | Per lookup | Per full check (3.5 lookups) |
|---|---|---|---|
| 100 | $25 | $0.25 | $0.88 |
| 1,000 | $25 | $0.025 | $0.09 |
| 10,000 | $55 | $0.0055 | $0.02 |
| 100,000 | $125 | $0.00125 | $0.004 |

Using the midpoints of §1. Success rate observed today was 100 % for lookups that
reached a page and ~75 % of session opens on first attempt during the portal's slow
stretch; a 15 % retry overhead does not change the orders of magnitude above.

## 4. People costs (not infrastructure, but the real budget)

| Item | One-off | Recurring |
|---|---|---|
| Legal review (Decree 13 / PDP Law filing, consent text, operator entity) | $1,500–4,000 | $500–1,000 / yr |
| Build MVP from PoC (web app, worker hardening, result model, i18n) | 3–5 engineer-weeks | |
| Operations (monitoring the portal's behaviour, adapter upkeep when the portal changes) | | 2–4 h / week |
| Vietnamese-language support / FAQ | | 2–4 h / week |

The adapter maintenance line matters most: a WebSphere portal redesign or a CAPTCHA
change breaks the adapter overnight. Budget for it and keep the mock fixtures current.

## 5. What would change the picture

- Geo-restriction confirmed (see `geographic-availability.md`): VM must be in Vietnam;
  prices similar, procurement slower (local entity, VAT invoice).
- Portal operator offers an API or a partnership: worker costs drop to near zero and
  legal risk drops with them.
- Volume above ~300,000/month: add a queue and 3+ workers; still < $400/month infra.
