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
