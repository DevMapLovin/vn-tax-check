# Legal and privacy review (desk research, 2026-12-03)

This is an engineering-side inventory of obligations and risks, written to brief a
Vietnamese lawyer. It is not legal advice. Items marked **LEGAL REVIEW** must be cleared
before public deployment.

## 1. What the product does, in legal terms

- Accepts, from an individual, their own identifiers (CCCD/CMND/passport/tax code, name).
- Submits them, on the individual's behalf and with their consent, to three public
  government lookup forms, solving nothing on their behalf except the form fill (the
  CAPTCHA is solved by the individual).
- Displays the official response and a screenshot of it back to the same individual.
- Stores nothing server-side; keeps the result only in the individual's browser tab.

So the product is a *self-service agent* for the individual, not a data broker and not a
database of debtors. Keeping it that way is the single most important legal choice.

## 2. Personal-data law

### 2.1 Decree 13/2023/NĐ-CP on personal data protection (in force 1 July 2023)
- ID numbers, name, DOB, gender, tax code are **basic personal data**; financial status
  (tax debt) and documents about legal restrictions can fall under **sensitive personal
  data** (Art. 2). Processing requires consent that is specific, freely given, documented,
  and withdrawable (Art. 11–12), plus a notice of purpose, data types, retention and
  recipients (Art. 13).
- The data subject is the person performing the lookup, so consent is obtainable at the
  point of use (checkbox with the exact purposes, no pre-ticking).
- **Impact assessment dossier**: controllers/processors must file a Personal Data
  Processing Impact Assessment with the Ministry of Public Security (A05) within 60 days of
  starting processing (Art. 24). Sensitive data processing heightens this. **LEGAL REVIEW**
  whether a no-storage self-lookup still requires the filing; assume yes.
- **Cross-border transfer** (Art. 25): sending Vietnamese citizens' personal data out of
  Vietnam requires a transfer impact assessment dossier and notification. If the browser
  worker runs outside Vietnam, every lookup is a transfer. Running the worker inside
  Vietnam avoids this for the lookup itself; the user's own browser abroad is not the
  controller's transfer. **LEGAL REVIEW**: worker location.

### 2.2 Law on Personal Data Protection (passed June 2025, effective 1 Jan 2026)
- Codifies and tightens Decree 13: explicit bans on buying/selling personal data, fines up
  to a percentage of revenue, stronger rules for sensitive data and for processing on
  behalf of others. The "no central database, no resale, no profiling" design is what
  keeps the product on the right side of it. **LEGAL REVIEW** of the final text and its
  guiding decree against this product before launch.

### 2.3 Cybersecurity Law 2018 and Decree 53/2022
- Data localisation and local-presence duties apply to certain foreign service providers
  on request of authorities. A small community tool is unlikely to be targeted, but a
  Vietnamese legal entity and in-country hosting pre-empt the question.

## 3. Using the government portals

- No terms of use were found on `gdt.gov.vn`; the footer requires citing the source.
  `dichvuthongtin.dkkd.gov.vn` has copyright text only; its paid products have their own
  terms (not used). Neither site states an automation policy. `robots.txt` on gdt.gov.vn
  disallows one named crawler only.
- Decree 42/2022/NĐ-CP (provision of online information and services by state agencies)
  obliges agencies to publish open data and service interfaces, but it gives third parties
  no explicit right to automate a CAPTCHA-protected form. The product therefore relies on
  the individual's own right to access their own public record, exercised through a tool
  of their choosing, with the human still solving the CAPTCHA. **LEGAL REVIEW**: confirm
  this characterisation; consider a courtesy notification to Cục Thuế's IT department and
  a request for an official lookup channel.
- The exit-suspension list is published by the tax authority under Luật Quản lý thuế
  2019 Art. 66 and Decree 126/2020 (as amended by Decree 49/2025), which also set the debt
  thresholds (individuals: 50 million VND overdue > 120 days) and the duty to notify the
  taxpayer. Re-displaying that public list to the person it concerns is consistent with
  the publication's purpose; aggregating it into a searchable third-party database of
  other people would not be. Keep lookups self-only.
- Criminal-law exposure (Penal Code Art. 289, illegal access to computer networks) arises
  from *circumventing* protection measures. The design must never bypass the CAPTCHA,
  the WAF or rate limits; detection → stop, never evade.

## 4. Privacy-by-design controls (implemented in the PoC / required in the product)

| Requirement (plan §10) | PoC status | Product requirement |
|---|---|---|
| Self-lookups only | UI framing; no enforcement | Consent text + per-session rate limits + no bulk API; consider requiring the user to re-type their number (no paste) is *not* recommended (accessibility); use abuse limits instead |
| No eTax/VNeID credentials, no OTP | Yes | Keep |
| No persistence of identifiers | Server keeps nothing; browser `sessionStorage` only | Same; add "Xoá kết quả" prominence; auto-clear on tab close (sessionStorage does) |
| No identifiers in URLs | Yes (POST bodies only) | Same |
| No identifiers / CAPTCHA / results in logs | Server logs status + timing only; portal message text only on error | Same, plus log scrubbing test |
| No raw government responses to analytics/error tracking | No analytics in PoC; third-party trackers blocked inside lookup contexts | Error tracker must receive status codes only |
| Cross-session isolation | One BrowserContext per lookup; closed on completion / 3-min TTL | Same; add per-process memory cap and periodic browser restart |
| TLS | PoC is localhost | TLS everywhere; HSTS |
| Expire abandoned sessions | 3 min | Same, configurable |
| Delete screenshots/artifacts | Screenshot kept in memory, returned once, never written | Same; forbid Playwright tracing/video in config |
| Prevent bulk search / enumeration | Not implemented | Per-IP and per-fingerprint limits, CAPTCHA per lookup is itself a brake, no API keys, no batch |
| No central database of debtors | Nothing stored | Architectural rule; write it into the privacy notice |

## 5. Items requiring legal review before public deployment

1. Impact-assessment filing with A05 (Decree 13 Art. 24) and whether a stateless tool
   is exempt.
2. Worker location and cross-border transfer dossier if any processing happens abroad.
3. Characterisation of automated-but-human-in-the-loop use of the government forms;
   whether to notify the Tax Department and request an official channel.
4. Consent text and privacy notice in Vietnamese meeting Decree 13 Art. 11–13.
5. Operator entity: Vietnamese legal entity vs foreign; liability disclaimer wording
   ("không phải cổng chính thức", "kết quả không phải xác nhận").
6. Handling of a *hit*: the screen then shows third-party data (company name, other
   persons' names in registry rows). Display to the data subject only, no sharing links.
7. Minors / representatives: whether a family member may look up on someone's behalf
   (plan says "appropriately authorised lookups"); recommend self-only for MVP.
