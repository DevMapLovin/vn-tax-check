// Headless compatibility smoke test: opens each portal once, sequentially, in an
// isolated context, confirms the lookup form and CAPTCHA load, and does NOT submit.
import { openSession, closeSession, shutdown, PORTALS, type Portal } from "./adapter.js";

const headless = process.env.HEADED !== "1";
const rounds = Number(process.env.ROUNDS || 1);
const out: any[] = [];
for (let r = 0; r < rounds; r++) {
  for (const portal of Object.keys(PORTALS) as Portal[]) {
    const t0 = Date.now();
    try {
      const { session, captchaPng, loadMs, httpStatus } = await openSession(portal, { headless });
      const cookies = await session.context.cookies();
      out.push({ round: r + 1, portal, ok: true, httpStatus, loadMs, captchaBytes: Buffer.from(captchaPng, "base64").length, cookieNames: cookies.map((c) => c.name) });
      await closeSession(session);
    } catch (e: any) {
      out.push({ round: r + 1, portal, ok: false, status: e?.status, error: String(e?.message ?? e).slice(0, 200), ms: Date.now() - t0 });
    }
    await new Promise((res) => setTimeout(res, 2000)); // polite spacing
  }
}
await shutdown();
console.log(JSON.stringify({ headless, results: out }, null, 2));
