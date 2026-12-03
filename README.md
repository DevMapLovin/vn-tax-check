# Kiểm tra trước khi về Việt Nam — vn-tax-check

Community tool by MapLovin that lets overseas Vietnamese check, from their own browser,
whether the Tax Department has published an exit-suspension notice for their ID numbers,
and whether the business registry lists them in any enterprise. Lookups go straight to the
official portals in an isolated browser session; the CAPTCHA is solved by the user;
nothing is stored.

- `poc/` — Playwright + TypeScript proof of concept (adapters, local UI, mock portal, tests, load test)
- `docs/research/` — portal analysis, automation compatibility, geographic availability, legal & privacy, load test, feasibility report (CONDITIONAL GO)
- `docs/architecture/` — proposed architecture and cost estimation

```powershell
cd poc; npm install; npx playwright install chromium; npm run ui   # http://localhost:3210
npm test; npm run loadtest                                           # offline, against the mock
```

Independent service, not an official government portal. "Không tìm thấy" does not mean
you have no tax debt or are guaranteed to be allowed to leave Vietnam.
