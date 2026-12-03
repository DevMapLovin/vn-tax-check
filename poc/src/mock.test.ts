// End-to-end through the real adapter against the local mock portal (no network).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { startMock, type MockHandle } from "./mock/mockPortal.js";
import { openSession, submitLookup, closeSession, shutdown, getBrowserForTests, PORTALS, type Session } from "./adapter.js";

let mock: MockHandle;

before(async () => {
  mock = await startMock(0);
  process.env.PORTAL_BASE = mock.url;
});
after(async () => {
  await shutdown();
  await mock.close();
});

async function answerFor(session: Session): Promise<string> {
  const src = await session.page.$eval("#frm_dngtgt img.captchaImg", (i) => (i as HTMLImageElement).getAttribute("src") || "");
  const id = new URL(src, mock.url).searchParams.get("id");
  assert.ok(id, "captcha id in img src");
  const r = await fetch(`${mock.url}/__mock/answer?id=${encodeURIComponent(id)}`);
  return (await r.text()).trim();
}

test("PORTAL_BASE override is applied", () => {
  assert.equal(PORTALS.xc.url, `${mock.url}/wps/portal/Home/nt/xc`);
  assert.equal(PORTALS.se.url, `${mock.url}/wps/portal/Home/nt/se`);
});

test("hit: docNumber ending in 1 returns RECORDS_FOUND with 8 columns and 2 fake rows", async () => {
  const { session, captchaPng, taxOffices } = await openSession("xc", { headless: true });
  try {
    assert.ok(Buffer.from(captchaPng, "base64").length > 100, "captcha png captured");
    assert.equal(taxOffices.length, 4);
    const r = await submitLookup(session, { docType: "cccd", docNumber: "000000000001", captcha: await answerFor(session) });
    assert.equal(r.status, "RECORDS_FOUND", r.message);
    assert.equal(r.columns?.length, 8);
    assert.equal(r.rows?.length, 2);
    assert.ok(r.newCaptchaPng, "re-issued captcha captured");
  } finally {
    await closeSession(session);
  }
});

test("no hit: docNumber ending in 2 returns NO_RECORD_FOUND", async () => {
  const { session } = await openSession("xc", { headless: true });
  try {
    const r = await submitLookup(session, { docType: "cccd", docNumber: "000000000002", captcha: await answerFor(session) });
    assert.equal(r.status, "NO_RECORD_FOUND", r.message);
    assert.equal(r.rows?.length ?? 0, 0);
  } finally {
    await closeSession(session);
  }
});

test("wrong captcha returns CAPTCHA_INVALID and a fresh captcha", async () => {
  const { session } = await openSession("se", { headless: true });
  try {
    const r = await submitLookup(session, { docType: "cccd", docNumber: "000000000001", captcha: "zzzzz" });
    assert.equal(r.status, "CAPTCHA_INVALID", r.message);
    assert.ok(r.newCaptchaPng);
  } finally {
    await closeSession(session);
  }
});

test("no browser contexts are leaked", async () => {
  assert.equal(getBrowserForTests()?.contexts().length ?? 0, 0);
});
