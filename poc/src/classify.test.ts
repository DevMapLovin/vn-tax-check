import { test } from "node:test";
import assert from "node:assert/strict";
import { classifyResultText } from "./adapter.js";

test("observed no-result page is NO_RECORD, not CAPTCHA", () => {
  const t = "Danh sách NNT ... Số giấy tờ (CMT/CCCD/Hộ chiếu) Ngày ban hành ... Mã xác nhận* Không tìm thấy kết quả phù hợp! Tìm kiếm";
  const c = classifyResultText(t);
  assert.equal(c.noData, true);
  assert.equal(c.captchaError, false);
  assert.match(c.message ?? "", /Không tìm thấy kết quả phù hợp/);
});
test("plain form with label only is neither", () => {
  const c = classifyResultText("Số giấy tờ (CMT/CCCD/Hộ chiếu) Mã xác nhận* Tìm kiếm");
  assert.equal(c.noData, false); assert.equal(c.captchaError, false);
});
test("explicit captcha error phrasing is CAPTCHA", () => {
  const c = classifyResultText("Mã xác nhận* Mã xác nhận không đúng! Tìm kiếm");
  assert.equal(c.captchaError, true); assert.equal(c.noData, false);
});
