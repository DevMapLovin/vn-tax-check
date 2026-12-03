import { chromium } from "playwright";
const b = await chromium.launch({ headless: true });
let c1, p1, ok = false, attempts = 0;
while (!ok && attempts < 25) { attempts++; c1 = await b.newContext({ locale: "vi-VN" }); p1 = await c1.newPage();
  try { await p1.goto("https://gdt.gov.vn/wps/portal/Home/nt/xc", { waitUntil: "commit", timeout: 12000 }); await p1.waitForSelector("#frm_dngtgt", { timeout: 15000 }); ok = true; } catch { await c1.close(); await new Promise(r => setTimeout(r, 5000)); } }
if (!ok) { console.log(JSON.stringify({ result: "portal unreachable after 25 attempts (~7 min)" })); process.exit(1); }
const ua = await p1!.evaluate(() => navigator.userAgent);
const captchaUrl = await p1!.$eval("#frm_dngtgt img.captchaImg", (i) => (i as HTMLImageElement).src);
const actionUrl = await p1!.evaluate(() => { const m = (document.body.innerHTML.match(/function search\(\)\{[\s\S]*?action = '([^']+)'/) || [])[1]; return m ? new URL(m, location.href).href : null; });
const cookies = await c1!.cookies();
await c1!.close();
const c2 = await b.newContext({ locale: "vi-VN", userAgent: ua });
await c2.addCookies(cookies);
const p2 = await c2.newPage();
const resp = await p2.request.post(actionUrl!, { form: { loaiTbThxc: "01", cmd: "search", cqt: "", tin: "", tenTin: "", tinCn: "", tenTinCn: "", giayTo: "", ngayThTuStr: "", ngayThDenStr: "", captcha: "zzzz", pageNumber: "1" }, timeout: 60000 });
const html = await resp.text();
await p2.setContent(html);
const text = await p2.evaluate(() => document.body.innerText.replace(/\s+/g, " "));
const i = text.indexOf("Mã xác nhận");
console.log(JSON.stringify({ step1: { attempts, cookieNames: cookies.map(c => c.name), captcha: !!captchaUrl, action: !!actionUrl }, step2: { status: resp.status(), blocked: html.includes("Request Rejected"), formPresent: html.includes("frm_dngtgt"), newCaptcha: /captcha\.png\?id=/.test(html), around: text.slice(i, i + 160) } }));
await b.close();
