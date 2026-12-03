import type { VercelRequest, VercelResponse } from "@vercel/node";
import { submitStateless } from "../src/stateless.js";
import { json, readBody, log } from "./_common.js";

export const config = { maxDuration: 120 };

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== "POST") return json(res, 405, { error: "POST only" });
  const body = readBody(req);
  const token = String(body.sessionId ?? "");
  const captcha = String(body.captcha ?? "").trim();
  const docNumber = String(body.docNumber ?? "").trim();
  if (!token || !captcha) return json(res, 400, { error: "sessionId and captcha required" });
  if (!docNumber && body.browse !== true) return json(res, 400, { error: "docNumber required" });
  const r = await submitStateless(token, { docType: body.docType, docNumber, captcha });
  const { newToken, ...rest } = r;
  log(`lookup portal=${r.portal} status=${r.status} http=${r.httpStatus ?? "-"} ${r.elapsedMs}ms rows=${r.rows?.length ?? 0}`);
  // On CAPTCHA_INVALID the UI reuses `sessionId`; hand it the refreshed token under that name.
  return json(res, 200, newToken ? { ...rest, sessionId: newToken } : rest);
}
