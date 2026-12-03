# Official data sources (as verified on 2026-12-03)

All sources below were opened in a real browser from Vietnam on the date above and, where
marked, exercised end to end through the PoC. "Authoritative" means operated by the
issuing authority itself; nothing here is a mirror or an aggregator.

## A. Sources used by the PoC

| # | Purpose | Operator | URL | Identifier accepted | Access control | Status |
|---|---|---|---|---|---|---|
| 1 | Exit-suspension notices: suspension, extension, cancellation (tạm hoãn / gia hạn / hủy bỏ) | Cục Thuế (Tax Department, Ministry of Finance) | `gdt.gov.vn/wps/portal/Home/nt/xc` | Org tax code, org name, personal tax code, personal name, ID document number (CMND/CCCD/passport, single field), notice-date range, tax office | Image CAPTCHA per search; F5 WAF | Verified end to end (no-hit case); hit case seen once (20 rows) but columns not captured |
| 2 | Advance notices that a suspension *will* be applied (sẽ tạm hoãn) | Cục Thuế | `gdt.gov.vn/wps/portal/Home/nt/se` | Same fields as #1 | Same | Verified end to end (no-hit case) |
| 3 | Individuals' roles in enterprises (vai trò của cá nhân) | Cục Phát triển doanh nghiệp tư nhân và KTTT / National Business Registration Portal (Ministry of Finance) | `dichvuthongtin.dkkd.gov.vn` → Dịch vụ thông tin → Vai trò của cá nhân | ID document type + number, issuing place, name, gender, DOB range, enterprise code/name | None for the free person-row search; account + fee (150,000 VND) for the enterprise-list report; a "not a robot" verification was seen once by the owner during manual use (trigger unknown) | Verified end to end against the owner's manual results (number and name searches) |

## B. Sources inspected but not integrated

| # | Purpose | URL | Why not integrated yet |
|---|---|---|---|
| 4 | Tax-debt enforcement decisions (QĐ cưỡng chế nợ thuế) | `gdt.gov.vn/wps/portal/Home/nt/cc` | Searchable by **tax code / name / decision number only**, no ID-document field. Useful as a second step once an enterprise tax code is known. Form `frm_dlt`, same CAPTCHA mechanism. |
| 5 | Termination of enforcement decisions | `gdt.gov.vn/wps/portal/Home/nt/cd` | As #4 (`loaiQd=2`). |
| 6 | Tax-code lookup for individuals (tra cứu MST cá nhân) | `tracuunnt.gdt.gov.vn/tcnnt/mstcn.jsp` | Behind the same F5 WAF; rejected a bare `Mozilla/5.0` client with the WAF block page. Not inspected further. Would give the personal tax code from a CCCD, which #4/#5 and eTax need. |

## C. Sources that require Vietnamese credentials (explicitly out of scope)

| Purpose | URL / app | Why excluded |
|---|---|---|
| Personal tax account, debts, notices (incl. the suspension document the FB case saw) | eTax Mobile app; `canhan.gdt.gov.vn` | Requires eTax account and Vietnamese phone/OTP or VNeID; the product must not collect these. Reported by overseas users as not reachable from abroad (one anecdote; untested here). |
| Enterprise tax portal | `thuedientu.gdt.gov.vn` | Digital-signature / account login. |
| Immigration status | Cục Quản lý xuất nhập cảnh (`xuatnhapcanh.gov.vn`) | No public self-lookup of exit-suspension orders exists; the tax portal's notices are the public trace. |

## D. What each source does and does not establish

- A hit on #1 is a *published tax-authority notice*; whether it is currently in force
  depends on later extension/cancellation documents in the same list. Do not infer the
  current legal status from the newest row without reading the document type.
- A hit on #2 is a *warning*, not a suspension.
- A no-hit on #1/#2 is "no published notice under this identifier on this date". It is not
  proof of no tax debt and not a guarantee of exit. Notices may be keyed to an old CMND or
  to a company the person is listed under, so every identifier the person has ever held
  must be searched.
- #3 answers a different question: *is this person recorded as founder/manager of any
  enterprise?* It explains why a notice may exist (the 2026-12 Facebook case: a branch
  registered under a duplicate 9-digit CMND). Rows are person records; the same person
  appears several times (one per document record, sometimes with no document), and the
  free view does not list the enterprises. A match is a candidate for human comparison by
  name and birth date, never a confirmed link, because legacy CMND numbers are reused.
- Debt (#4/#5) and suspension (#1/#2) are separate datasets and must stay separate in
  the result model.

## E. Terms of use, robots, attribution

- No terms-of-use page was found on `gdt.gov.vn`; the footer asks that the source be
  cited when republishing ("Ghi rõ nguồn https://gdt.gov.vn khi phát hành thông tin từ
  website này"). `robots.txt` disallows only `coccocbot`.
- `dichvuthongtin.dkkd.gov.vn` has no robots.txt and a copyright footer only; the paid
  product terms apply to the report, not to the free search.
- Neither site publishes an automation policy. Absence of a prohibition is not permission;
  see `legal-and-privacy.md`.

## F. Official guidance published for overseas Vietnamese (Tuổi Trẻ, 1 Dec 2026)

Article: `tuoitre.vn/cuc-thue-huong-dan-kieu-bao-tra-cuu-thong-tin-tam-hoan-xuat-canh-100261201093842629.htm`.
The Tax Department (Cục Thuế) told the paper that overseas Vietnamese can check exit-
suspension status at exactly the two public URLs used here (nt/xc and nt/se) or via
eTax Mobile (tax account or VNeID level 2 → "Tra cứu thông báo"). Other points relevant
to the product:
- Notices are sent electronically to immigration, to the taxpayer, and published on the
  tax portal; many taxpayers never receive them because they left their registered
  address or do not use e-tax accounts — hence discovery at the airport.
- Decree 252/2026 makes Vietnamese emigrants with unpaid tax subject to exit suspension.
- Cumulative figures Jul 2007–Oct 2026: >250,000 suspension notices, >240,000 of them
  concerning owners of enterprises/household businesses no longer at the registered
  address. The ministry acknowledges identity-misuse cases (people registered as company
  founders without their knowledge) and has said such persons will not be suspended.
- Advice given: check both tax status and *enterprise* records before travelling; contact
  the managing tax office on any discrepancy; pay via eTax Mobile or the tax service
  portal; overseas missions have citizen-protection hotlines.
- Reader comments under the article claim the two portals are IP-blocked abroad and that
  the "sẽ tạm hoãn" list has ~19,000 pages with no per-person search. Our probes from six
  regions found no IP block (see `geographic-availability.md`); the per-person search by
  document number does exist on both pages. The guide does not mention the registry's
  individual-role search, which is the only public way to find an unknown enterprise
  linked to one's ID.
