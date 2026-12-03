import type { VercelRequest, VercelResponse } from "@vercel/node";

export const SEC = {
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "referrer-policy": "no-referrer",
  "cache-control": "no-store",
};

export function json(res: VercelResponse, code: number, body: unknown) {
  for (const [k, v] of Object.entries(SEC)) res.setHeader(k, v);
  res.status(code).json(body);
}

export function readBody(req: VercelRequest): any {
  const b = req.body;
  if (!b) return {};
  if (typeof b === "string") { try { return JSON.parse(b); } catch { return {}; } }
  return b;
}

export function log(msg: string) {
  console.log(`[${new Date().toISOString()}] ${msg}`);
}
