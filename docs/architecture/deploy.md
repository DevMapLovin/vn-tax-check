# Deploying the public beta

The worker needs a long-lived process with Chromium, so it runs as a container, not as a
serverless function. Image: `poc/Dockerfile` (base `mcr.microsoft.com/playwright:v1.65.2-noble`).

## Runtime settings

| Env | Default | Set in production |
|---|---|---|
| `PORT` | 3210 | as the host requires |
| `HOST` | 127.0.0.1 | `0.0.0.0` (the Dockerfile sets it) |
| `TRUST_PROXY` | 0 | `1` behind the platform router, so per-IP limits see the real client IP |
| `MAX_SESSIONS_PER_IP` | 3 | 3 |
| `MAX_LOOKUPS_PER_IP_PER_HOUR` | 30 | 30 |
| `MAX_OPEN_SESSIONS` | 20 | 20 on 2 vCPU / 4 GB, 25 on 4 vCPU / 8 GB |

Health: `GET /healthz`. Memory: give the container ≥ 2 GB; Chromium contexts are ~60–120 MB each.
Region: any region reached the portals in the probes; Singapore or Vietnam have the lowest latency.
TLS: terminated by the platform. Logs contain status codes and timings only.

## One-command deploys (pick one; each needs an account and a CLI login)

**Fly.io** (closest regions: `sin`, `hkg`, `nrt`; 2 GB shared VM ≈ $10–15/mo)
```
fly launch --no-deploy --name vn-tax-check --region sin --dockerfile poc/Dockerfile
fly scale memory 2048
fly secrets set TRUST_PROXY=1
fly deploy
```

**Railway** (Dockerfile auto-detected; set root to `poc`, add `TRUST_PROXY=1`, 2 GB plan)
```
railway init && railway up
```

**Render** (Web Service → Docker, root `poc`, instance ≥ Standard 2 GB, env `TRUST_PROXY=1`)

**Any VPS with Docker** (Viettel IDC / VNPT / FPT / CMC for in-country hosting)
```
docker build -t vn-tax-check poc && docker run -d --restart unless-stopped -p 127.0.0.1:3210:3210 \
  -e TRUST_PROXY=1 --memory 2g --name vn-tax-check vn-tax-check
# then a reverse proxy (Caddy: `caddy reverse-proxy --from tracuu.maplovin.com --to 127.0.0.1:3210`)
```

## Before announcing it
- Legal items in `../research/legal-and-privacy.md` §5 are still open; the page is labelled
  "Bản thử nghiệm công khai" and stores nothing, which keeps exposure low but is not clearance.
- Keep the multi-region probe running; if the portal starts returning block pages, the
  adapter reports ACCESS_RESTRICTED and the right response is to pause, not to route around.

## Vercel (public beta, deployed 2026-12-03)

Production: `https://vn-tax-check.vercel.app` → custom domain `tracuu.maplovin.com` once the
CNAME is in place. Project `maplovin/vn-tax-check`, root directory `poc`, region `sin1`,
Fluid compute, functions with `maxDuration` 120 s / 2 GB.

How it fits a serverless host: the tax portal's CAPTCHA is bound to its own server-side
session (cookies), not to our browser process (verified live, technical analysis §10). So:
1. `POST /api/session` opens the page in a throw-away Chromium, returns the CAPTCHA image
   and a sealed token (AES-256-GCM via `TOKEN_SECRET`) holding the portal cookies, form
   action URL and user agent. The function then exits; nothing is stored.
2. `POST /api/lookup` restores the cookies into a fresh context and replays the form POST
   with the user's answer, classifies the returned HTML, and screenshots it. A wrong answer
   returns a new image and a refreshed token.
3. `POST /api/registry` is a single invocation (no CAPTCHA).
Chromium on Vercel: `playwright-core` + `@sparticuz/chromium` (`src/launch.ts` picks it
when `VERCEL` is set; locally the full Playwright build is used).

Operational notes
- Git pushes do not auto-deploy (project has git deployments disabled). The project's Root
  Directory is `poc`, so deploy from the repository root (linked with `vercel link`):
  `vercel deploy --prod --scope maplovin --yes`. Running it inside `poc/` fails with
  "Root Directory poc does not exist".
- 2026-12-03 12:36–12:48 UTC: every session open from sin1 timed out while the same pages
  answered in 0.2 s from Vietnam; a hkg1 probe saw 20–40 s first-byte stalls at the same
  minute. It cleared by itself. The user sees SOURCE_UNAVAILABLE and can retry.
- Rate limiting from `server.ts` does not apply here (no shared state); the per-lookup
  CAPTCHA is the brake. Add Vercel WAF rate-limit rules on `/api/*` before announcing.
- Verified from production: session open on nt/xc 8–15 s (CAPTCHA returned), health OK.
  Registry returned SOURCE_UNAVAILABLE at deploy time because the registry site itself
  was down (HTTP 500 from Vietnam, redirect loop from Singapore at the same minute).
- Residual risk: the F5 layer might bind the session to the client IP; two invocations
  may egress from different IPs. First real lookups will show it (ACCESS_RESTRICTED or
  CAPTCHA_INVALID on a correct code). If so, pin the worker to a Vietnamese VPS instead.
