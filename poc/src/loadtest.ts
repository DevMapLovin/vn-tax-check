// Offline load test: the real Playwright adapter against the local mock portal.
// Concurrency ladder (1,5,10,25,50) x 3 waves, then fault-injection scenarios.
// Writes poc/loadtest-results.json and prints a markdown summary. Never touches the real portal.
import { writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { startMock, type MockMode, type MockScope } from "./mock/mockPortal.js";
import { openSession, submitLookup, closeSession, shutdown, getBrowserForTests, type LookupStatus, type Session } from "./adapter.js";

const LEVELS = (process.env.LEVELS ? process.env.LEVELS.split(",").map(Number) : [1, 5, 10, 25, 50]).filter((n) => n > 0);
const WAVES = Number(process.env.WAVES || 3);
const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "loadtest-results.json");

const mock = await startMock(0);
process.env.PORTAL_BASE = mock.url;
console.log(`mock portal at ${mock.url}`);

type Outcome = { status: LookupStatus | string; ok: boolean; ms: number; phase: "open" | "submit" | "done"; message?: string };

async function setMode(m: { latencyMs?: number; failRate?: number; mode?: MockMode; scope?: MockScope }) {
  const r = await fetch(`${mock.url}/__mock/mode`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(m) });
  if (!r.ok) throw new Error(`mode set failed: ${r.status}`);
}
async function resetMode() { await setMode({ latencyMs: 0, failRate: 0, mode: "ok", scope: "all" }); }

async function answerFor(session: Session): Promise<string> {
  const src = await session.page.$eval("#frm_dngtgt img.captchaImg", (i) => (i as HTMLImageElement).getAttribute("src") || "");
  const id = new URL(src, mock.url).searchParams.get("id") || "";
  const r = await fetch(`${mock.url}/__mock/answer?id=${encodeURIComponent(id)}`);
  return (await r.text()).trim();
}

interface LookupOpts { hit: boolean; wrongCaptcha?: boolean; expireSession?: boolean; expect: (LookupStatus | string)[] }

/** One full lookup: open -> captcha answer -> submit -> close. Never throws. */
async function lookup(o: LookupOpts): Promise<Outcome> {
  const t0 = Date.now();
  let session: Session | null = null;
  try {
    const opened = await openSession("xc", { headless: true });
    session = opened.session;
    const captcha = o.wrongCaptcha ? "zzzzz" : await answerFor(session);
    if (o.expireSession) {
      await new Promise((r) => setTimeout(r, 2000));
      await session.context.close();
    }
    const r = await submitLookup(session, { docType: "cccd", docNumber: o.hit ? "000000000001" : "000000000002", captcha });
    return { status: r.status, ok: o.expect.includes(r.status), ms: Date.now() - t0, phase: "done", message: r.status === "INCOMPLETE_LOOKUP" || r.status === "UNKNOWN" ? r.message?.slice(0, 120) : undefined };
  } catch (e: any) {
    const status = e?.status ?? `THROWN:${e?.name ?? "Error"}`;
    return { status, ok: o.expect.includes(status), ms: Date.now() - t0, phase: session ? "submit" : "open", message: String(e?.message ?? e).slice(0, 120) };
  } finally {
    if (session) await closeSession(session);
  }
}

function pct(sorted: number[], p: number): number {
  if (!sorted.length) return 0;
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))];
}
const mb = (n: number) => Math.round(n / 1024 / 1024);
const leaked = () => getBrowserForTests()?.contexts().length ?? 0;

async function runWave(n: number, mk: (i: number) => LookupOpts): Promise<{ outcomes: Outcome[]; wallMs: number; leakedContexts: number }> {
  const t0 = Date.now();
  const outcomes = await Promise.all(Array.from({ length: n }, (_, i) => lookup(mk(i))));
  return { outcomes, wallMs: Date.now() - t0, leakedContexts: leaked() };
}

const normal = (i: number): LookupOpts => ({ hit: i % 2 === 0, expect: [i % 2 === 0 ? "RECORDS_FOUND" : "NO_RECORD_FOUND"] });

function dist(outs: Outcome[]): Record<string, number> {
  const d: Record<string, number> = {};
  for (const o of outs) d[o.status] = (d[o.status] ?? 0) + 1;
  return d;
}

// ---------------- concurrency ladder ----------------
let peakRss = process.memoryUsage().rss;
const levels: any[] = [];
const runStart = Date.now();
for (const n of LEVELS) {
  await resetMode();
  const rssBefore = process.memoryUsage().rss;
  const all: Outcome[] = [];
  let wall = 0;
  let maxLeak = 0;
  const waveWalls: number[] = [];
  for (let w = 0; w < WAVES; w++) {
    const r = await runWave(n, normal);
    all.push(...r.outcomes);
    wall += r.wallMs;
    waveWalls.push(r.wallMs);
    maxLeak = Math.max(maxLeak, r.leakedContexts);
    peakRss = Math.max(peakRss, process.memoryUsage().rss);
  }
  const rssAfter = process.memoryUsage().rss;
  const lat = all.map((o) => o.ms).sort((a, b) => a - b);
  const okCount = all.filter((o) => o.ok).length;
  const row = {
    concurrency: n, waves: WAVES, count: all.length, success: okCount, successRate: +(okCount / all.length).toFixed(4),
    p50Ms: pct(lat, 50), p95Ms: pct(lat, 95), p99Ms: pct(lat, 99), maxMs: lat[lat.length - 1] ?? 0,
    wallMs: wall, waveWallMs: waveWalls, throughputPerS: +(all.length / (wall / 1000)).toFixed(2),
    rssBeforeMB: mb(rssBefore), rssAfterMB: mb(rssAfter), leakedContexts: maxLeak,
    statuses: dist(all), failures: all.filter((o) => !o.ok).slice(0, 5).map((o) => ({ status: o.status, phase: o.phase, message: o.message })),
  };
  levels.push(row);
  console.log(`level ${n}: ${okCount}/${all.length} ok, p50 ${row.p50Ms}ms p95 ${row.p95Ms}ms, wall ${wall}ms, leaked ${maxLeak}, rss ${row.rssBeforeMB}->${row.rssAfterMB}MB`);
}

// ---------------- fault scenarios ----------------
interface Scenario { name: string; n: number; mode: Parameters<typeof setMode>[0]; mk: (i: number) => LookupOpts; note?: string }
const faultOn = (mode: MockMode, scope: MockScope, expect: string[]): Pick<Scenario, "mode" | "mk"> => ({
  mode: { mode, scope, latencyMs: 0, failRate: 0 },
  mk: (i) => ({ hit: i % 2 === 0, expect }),
});
const scenarios: Scenario[] = [
  { name: "latency-3000ms", n: 5, mode: { latencyMs: 3000, mode: "ok", scope: "all" }, mk: normal, note: "3 s on every portal request (open + captcha + submit); must still succeed" },
  { name: "429@submit", n: 5, ...faultOn("429", "submit", ["ACCESS_RESTRICTED"]) },
  { name: "403@submit", n: 5, ...faultOn("403", "submit", ["ACCESS_RESTRICTED"]) },
  { name: "500@submit", n: 5, ...faultOn("500", "submit", ["SOURCE_UNAVAILABLE"]) },
  { name: "503@submit", n: 5, ...faultOn("503", "submit", ["SOURCE_UNAVAILABLE"]) },
  { name: "block@submit", n: 5, ...faultOn("block", "submit", ["ACCESS_RESTRICTED"]) },
  { name: "malformed@submit", n: 5, ...faultOn("malformed", "submit", ["UNKNOWN"]) },
  { name: "wrong-captcha", n: 5, mode: { mode: "ok", scope: "all", latencyMs: 0 }, mk: (i) => ({ hit: i % 2 === 0, wrongCaptcha: true, expect: ["CAPTCHA_INVALID"] }) },
  { name: "session-expiry", n: 5, mode: { mode: "ok", scope: "all", latencyMs: 0 }, mk: (i) => ({ hit: i % 2 === 0, expireSession: true, expect: ["INCOMPLETE_LOOKUP"] }), note: "context closed 2 s after open, then submit" },
  { name: "429@open", n: 5, ...faultOn("429", "open", ["SOURCE_UNAVAILABLE"]), note: "openSession: HTTP 429 page without the form; 20 s selector wait then throws" },
  { name: "503@open", n: 5, ...faultOn("503", "open", ["SOURCE_UNAVAILABLE"]) },
  { name: "block@open", n: 5, ...faultOn("block", "open", ["ACCESS_RESTRICTED"]) },
  { name: "malformed@open", n: 5, ...faultOn("malformed", "open", ["SOURCE_UNAVAILABLE"]) },
  { name: "timeout@open", n: 1, ...faultOn("timeout", "all", ["SOURCE_UNAVAILABLE", "INCOMPLETE_LOOKUP"]), note: "socket held; adapter first-load timeout 12 s x 3 attempts" },
];
const faults: any[] = [];
for (const s of scenarios) {
  await setMode(s.mode);
  const r = await runWave(s.n, s.mk);
  await resetMode();
  peakRss = Math.max(peakRss, process.memoryUsage().rss);
  const okCount = r.outcomes.filter((o) => o.ok).length;
  const lat = r.outcomes.map((o) => o.ms).sort((a, b) => a - b);
  const row = {
    scenario: s.name, concurrency: s.n, mode: s.mode, count: r.outcomes.length, asExpected: okCount, expected: s.mk(0).expect,
    statuses: dist(r.outcomes), p50Ms: pct(lat, 50), maxMs: lat[lat.length - 1] ?? 0, wallMs: r.wallMs, leakedContexts: r.leakedContexts,
    samples: r.outcomes.slice(0, 2).map((o) => ({ status: o.status, phase: o.phase, message: o.message })), note: s.note,
  };
  faults.push(row);
  console.log(`fault ${s.name}: ${JSON.stringify(row.statuses)} (${okCount}/${r.outcomes.length} as expected), wall ${r.wallMs}ms, leaked ${r.leakedContexts}`);
}

await shutdown();
await mock.close();

const results = {
  generatedAt: new Date().toISOString(),
  node: process.version, platform: `${process.platform} ${process.arch}`, cpus: (await import("node:os")).cpus().length,
  mock: { url: mock.url, note: "local mock; no real portal traffic; all identifiers fake" },
  totalWallMs: Date.now() - runStart, peakRssMB: mb(peakRss), levels, faults,
};
writeFileSync(OUT, JSON.stringify(results, null, 2));

// ---------------- markdown ----------------
const md: string[] = [];
md.push("", "| conc | n | success | p50 ms | p95 ms | p99 ms | wall ms | req/s | RSS MB before->after | leaked ctx |", "|---|---|---|---|---|---|---|---|---|---|");
for (const l of levels) md.push(`| ${l.concurrency} | ${l.count} | ${(l.successRate * 100).toFixed(1)}% | ${l.p50Ms} | ${l.p95Ms} | ${l.p99Ms} | ${l.wallMs} | ${l.throughputPerS} | ${l.rssBeforeMB}->${l.rssAfterMB} | ${l.leakedContexts} |`);
md.push("", "| scenario | conc | statuses | as expected | p50 ms | wall ms | leaked ctx |", "|---|---|---|---|---|---|---|");
for (const f of faults) md.push(`| ${f.scenario} | ${f.concurrency} | ${Object.entries(f.statuses).map(([k, v]) => `${k}=${v}`).join(", ")} | ${f.asExpected}/${f.count} | ${f.p50Ms} | ${f.wallMs} | ${f.leakedContexts} |`);
md.push("", `total wall ${(results.totalWallMs / 1000).toFixed(1)} s, peak RSS ${results.peakRssMB} MB (node process only; Chromium is separate), results: ${OUT}`);
console.log(md.join("\n"));
