# Production image for the lookup worker + demo UI.
# Playwright's official image ships Chromium and all OS deps for this exact version.
FROM mcr.microsoft.com/playwright:v1.65.2-noble

WORKDIR /app
ENV NODE_ENV=production \
    PORT=3210 \
    HOST=0.0.0.0 \
    PLAYWRIGHT_BROWSERS_PATH=/ms-playwright

COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm i --no-save tsx@4 >/dev/null 2>&1 || npm i tsx@4 --no-audit --no-fund

COPY src ./src
COPY tsconfig.json ./

# Run as the unprivileged user provided by the Playwright image.
USER pwuser
EXPOSE 3210
HEALTHCHECK --interval=30s --timeout=5s --retries=3 CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["npx", "tsx", "src/server.ts"]
