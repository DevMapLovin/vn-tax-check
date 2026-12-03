import type { VercelRequest, VercelResponse } from "@vercel/node";
import { json } from "./_common.js";

export default function handler(_req: VercelRequest, res: VercelResponse) {
  return json(res, 200, { ok: true, runtime: "vercel", region: process.env.VERCEL_REGION ?? null });
}
