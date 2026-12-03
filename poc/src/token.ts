// Opaque session token for the stateless (serverless) flow: AES-256-GCM, keyed from
// TOKEN_SECRET. The token carries the official portal's session cookies and the form
// action URL — never the user's identifiers. It expires with the CAPTCHA (3 minutes).
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

const key = (() => {
  const secret = process.env.TOKEN_SECRET;
  if (!secret && process.env.VERCEL) throw new Error("TOKEN_SECRET must be set in production");
  return createHash("sha256").update(secret || "dev-only-token-secret").digest();
})();

export const TOKEN_TTL_MS = 3 * 60_000;

export function sealToken(payload: object): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const body = Buffer.concat([cipher.update(JSON.stringify({ ...payload, exp: Date.now() + TOKEN_TTL_MS })), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64url");
}

export function openToken<T = any>(token: string): T {
  const buf = Buffer.from(token, "base64url");
  const iv = buf.subarray(0, 12), tag = buf.subarray(12, 28), body = buf.subarray(28);
  const d = createDecipheriv("aes-256-gcm", key, iv);
  d.setAuthTag(tag);
  const obj = JSON.parse(Buffer.concat([d.update(body), d.final()]).toString());
  if (!obj.exp || obj.exp < Date.now()) throw new Error("token expired");
  return obj as T;
}
