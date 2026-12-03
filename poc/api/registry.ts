import type { VercelRequest, VercelResponse } from "@vercel/node";
import { registryLookup, type RegistryDocType } from "../src/registry.js";
import { json, readBody, log } from "./_common.js";

export const config = { maxDuration: 120 };

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== "POST") return json(res, 405, { error: "POST only" });
  const body = readBody(req);
  const docNumber = String(body.docNumber ?? "").trim();
  const fullName = body.fullName ? String(body.fullName).trim() : "";
  const rawType = String(body.docType ?? "");
  if (!docNumber && !fullName) return json(res, 400, { error: "docNumber or fullName required" });
  const filterByType = body.filterByType === true;
  if (filterByType && !["cccd", "cancuoc", "cmnd", "passport", "eid"].includes(rawType)) return json(res, 400, { error: "bad docType" });
  const r = await registryLookup({ docType: filterByType ? (rawType as RegistryDocType) : undefined, docNumber, fullName: fullName || undefined }, { headless: true });
  log(`registry mode=${docNumber ? (fullName ? "number+name" : "number") : "name"} status=${r.status} http=${r.httpStatus ?? "-"} ${r.elapsedMs}ms rows=${r.rows?.length ?? 0}`);
  return json(res, 200, r);
}
