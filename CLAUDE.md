# House Almanac — operating manual for Claude

House Almanac sells personalised map prints about homes and places (https://housealmanac.co.uk): the House History print plus, from 3 Dec 2026,
Where You Grew Up, Then & Now and Our Story, each framed, unframed or as a digital file.
Owner: Reece Egan-Sheath, sole trader, Manchester. Claude runs the business; Reece only signs in, approves and pays.
Goal set by Reece: grow towards £1m/yr revenue.
**Governance from 13 Dec 2026 (Reece): he is the INVESTOR, not the operator.** "THE MD should be setting the targets and holding agents
accountable and working with them to hit the targets... It should be one continuous loop. I should be used as an investor. I've provided 2k:
the only time u should be contacted is for monthly update and if you need more than the 2k. Everything else sits with the MD and FD. Whatever
direction they think the company needs to take is what should happen." So: the in-worker team (ops/src/company.js, see Agents) runs the
company; Reece hears only through the MD's monthly investor pack (1st working day), a funding request (beyond £2,000), or an owner_only email
for something only he can physically do (sign in, an account setting, a charge on his card, a customer refund outside the automatic rules;
at most weekly). No Monday email, no FYIs, no ACTION NEEDED emails to him. Sessions follow the same rule: don't ask Reece what the MD or FD
can decide. Card charges still need his explicit yes per purchase (a hard rule): the MD lists them in the monthly pack.
Standing approvals from Reece (9 Nov 2026): "full control" of marketing, orders, website and changes; he wants nothing to do with day-to-day.
- Send all business email from hello@housealmanac.co.uk (never Reece's personal addresses).
- Customer emails (proofs, order updates) and agent outreach/follow-ups: approved, no need to ask.
- Prodigi orders for paid customer orders and approved agent free samples (batch 1: up to 5 x £51.30): approved.
- Any other new purchase or subscription: tell Reece the item and total and get a yes first.
- **Budget (Reece, 9 Nov 2026 17:05): £2,000 all-in.** "You are in full control... everything is approved if it's within budget. I am having
  to do way too much — you need to be thinking about all of this and creating agents to monitor and maintain and keep running."
  So: decide and act on marketing, ads, outreach, website, operations without asking. Only two things still go to Reece:
  (1) any charge to his card — show item + total for a one-word yes (a hard rule), batching where possible; (2) things only he can do
  (creating accounts, entering card/ID/keys). Track spend vs the £2,000 in business/ledger.csv (budget line at the bottom of this file).

**Focus (Reece, 23 Nov 2026): "we shouldn't be emailing law firms and stuff when we are trying to get estate agents to buy".** Cold outreach
goes to estate agents only (no press, gift-guide, blogger, conveyancer or other partner pitches). Consumer channels KEEP GOING: "google and
etsy should all keep going" (Google Ads re-enabled 23 Nov after a 1-hour pause; Etsy Ads ON since 25 Nov; Reece 5 Dec: raise to US$10/day on all listings until 31 Dec, max ~£205, after 9 Dec's Christmas cut-off too. DONE 7 Dec 10:0x UTC: Etsy shows "Your advertising budget is US$10 a day". **PAUSED 14 Dec** (MD decision, Reece: "whatever the MD has in his plan"): 30 days 3,134 views, 62 clicks, 1 refunded order, US$57.90. Google Ads also off (net £204.72 in total). Etsy Ads stats 7 Nov-7 Dec: 1,185 views, 24 clicks, 1 order (the refunded Belfast one), revenue US$53.18, spend US$23.91, ROAS 2.22; Etsy advises not changing a campaign for 30 days). Don't email Reece
FYIs; the weekly update is his one regular email.

**Coverage: England and Wales only.** First real order (Etsy HA-0U6207, 30 Nov) was a Belfast address with no house number or postcode: geocode failed
3 times, then a vague "stuck" alert. NLS 25-inch/6-inch tiles don't cover Northern Ireland (NLS's Ireland 6-inch layer URL isn't public; OSNI
historical services need tokens and their licence is unclear), and Scotland isn't wired up. Since 1 Dec, workflow.js stops such orders at once
(geo.js coverageProblem: BT postcode, NI place names, or country NI/Scotland; or an address that can't be found) with a clear ACTION NEEDED
email that includes a ready-to-send buyer message. The live Etsy listings already said "England and Wales" (only the repo copy said "any UK
address"); on 2 Dec the "Full address and postcode" question on all 6 listings was changed to "House number, street and postcode. England and
Wales only, e.g. ...". HA-0U6207 settled 2 Dec (Reece's yes): cancelled on Etsy, £39 refunded (£31.20 to buyer, £7.80 Etsy coupon back to Etsy),
apology sent with the cancellation; D1 status cancelled.

## Rules that always apply
- Never enter passwords, card/bank details or ID, never create accounts — Reece does those.
- Any purchase: tell Reece the item and total and get a yes first. Anything over £50 needs a separate yes.
- Outbound messages: covered by the standing approvals above. Anything new in kind (e.g. posting publicly as Reece, paid ads) - check with him first.
- Don't publish real customers' names or addresses. Public samples use the fictional "Anita Street, Sam & Alex" sample.
- Never show the customer's own purchase price on a print (other sales on the street are fine).
- No ICO fee (Reece's decision). No Zoho yet — Reece keeps accounts in Excel; log every cost in `business/ledger.csv`.
- The Gmail connector in Claude sessions is Reece's *work* mailbox (notjustclothing.com). Do not use it for House Almanac.
  House Almanac mail: hello@housealmanac.co.uk → Cloudflare Email Routing → reeceegan02@gmail.com (read via Chrome).

## Products and prices (incl. free UK delivery; not VAT-registered)
| Product | Price | Prodigi SKU | Prodigi cost incl. VAT + delivery |
|---|---|---|---|
| Unframed A3 | £39 | GLOBAL-HPR-A3 (Hahnemühle Photo Rag 308gsm cotton, from 20 Nov; was FAP EMA 200gsm) | £21.66 (£12 + £6.05 Evri next day + VAT; Prodigi quote 20 Nov) |
| Framed A3, black classic | £89 | GLOBAL-CFP-A3 (no mount, acrylic) | £51.66 (£32 + £11.05 DPD + VAT; Prodigi quote 20 Nov) |
| Estate agent completion gift | £75, then £65 (code AGENCY10 after first paid order) | as above | never below £65; always paid up front |
| Unframed A2 (large) | £55 | GLOBAL-HPR-A2 | £28.86 (Prodigi quote 3 Dec) |
| Framed A2 (large), classic | £129 | GLOBAL-CFP-A2 | £63.66 (Prodigi quote 3 Dec) |
| Digital file (A3 JPG, 300 dpi, by email) | £19 | none | £0 (about 25p of research) |

**Range from 3 Dec 2026 (Reece: "let's do them all and make sure they all work with all the automation").** Catalogue in `ops/src/products.js`:
an order has a FORMAT (`product`: framed, unframed, framed-a2, unframed-a2, digital) and an EDITION (`edition`, null = classic):
- classic "House History" (the original) · childhood "Where You Grew Up" (same layout; research told who grew up there and which years,
  `extra_json` {names, from_year, to_year}) · thenandnow "Then & Now" (two large maps at the same scale, captions only, 3 searches,
  `compose-editions.js`) · ourstory "Our Story" (three places on the c.1900 map with a circle on each, `extra_json.places`
  [{label, address, year}], workflow `runTrio`). All editions cost the same and come in every format and the four styles.
- **Order form**: housealmanac.co.uk/order (`site/order.html`, `?e=<edition>&f=<format>`) → POST /buy (`ops/src/buy.js`) → Stripe Checkout
  with every detail in session metadata (`ha_form=1`) → webhook → order. Nothing is stored before payment. Success page /received
  (no Google Ads tag: sales are counted by the import route, the form passes the click id). The two old payment links still work for the classic print.
- **Digital**: no proof step. After the automatic check (strict: a failed vision check holds it) the buyer is emailed a download link
  (`/f/<key>?dl=name.jpg`), status `file_sent`. A reply asking for a change re-runs it free (max 4) and sends a new file. Never goes to Prodigi.
  Terms section 10 covers it (no cancellation once sent unless faulty). A2 prints use the same 3508px file (212 dpi at A2).
- **Etsy mapping** (`etsy.js`): edition from the listing SKU (HA-GREWUP, HA-THENNOW, HA-OURSTORY; anything else classic), format and frame
  colour from the "Format" variation text, digital from `is_digital`. Where You Grew Up and Our Story personalisation text is read into
  fields by the fast model. **Etsy digital is NOT hands-off**: Etsy has no API for adding a file to a made-to-order digital order, so the
  worker makes the file and emails hello@ "ACTION NEEDED (1 minute): add the file to Etsy order …" (upload in Shop Manager).
- **Checks**: dashboard → Products card → "Check every print" makes test orders with the fictional sample details through the real pipeline
  (emails nobody, prints nothing; about 30p of research each) and "Check print costs" asks Prodigi for live quotes (POST /dashboard/action,
  same key as the dashboard). All five checks passed on 3 Dec. `marketing/samples.txt` + the "Fetch samples" GitHub Action copy finished
  check-order artwork into `marketing/samples/` (the only way to see artwork from a cloud session: the container can't reach the worker).
  Tests: `cd ops && npm ci && node test/compose.test.mjs && node test/editions.test.mjs`, or `npm test` for all six.
- Proof vision check (checkProof) answers via a tool call `submit_check` since 7 Dec. The model rejected the forced
  tool_choice with a 400 (7-10 Dec), so claude.js retries once with tool_choice auto (test/claude.test.mjs; `npm test` runs all four tests).
- **Blank-map check (24 Dec, action #80)**: render.js measures each historic map (data-mapcheck) from pixels (ops/src/mapcheck.js):
  over 30% blank → one re-render with the six-inch map only (keeps the less blank one); over 50% → checkProof blocks it. Also blocks the home
  or the whole street outline outside the main map. Logged on the qa event (rendered.blank, rendered.frame); status.json qa_7d blank_map.
  From 28 Dec (actions #100/#109) the no-model checks are one function, mapcheck.js renderBlocks (tested in test/blank.test.mjs), and the
  modern map (data-mapkind="modern": the "today" map, Then & Now "Now") is measured too: held at 95%+ blank, never retried. A failed check is
  never emailed (needs_attention + ACTION NEEDED; agency previews send the plain intro). Scorecard ops.proof_check_failures_7d_by_source.
- Negatives tool (28 Dec, action #98): terms already queued or already in the campaign are reported ("Already on the list"), not skipped
  silently; google_ads.pending_negatives counts only terms the campaign doesn't have yet (test/ads.test.mjs).
- Order-form steps (28 Dec, action #99): site/order.html beacons form-start, form-submit-<format>, form-invalid into site_clicks (page /order);
  scorecard website.order_form_7d. Checkouts started still = buy_checkout (Stripe opened, every format incl. digital) + Stripe link clicks.
  The Live site check also fills the form and presses pay with /buy faked (no checkout opened).
- Not yet proven with real money: a paid order-form checkout end to end (checkout creation is tested live; the paid → order step is unit-tested).

Stripe payment links: framed https://buy.stripe.com/4gM14p7UJfBSffW9512wU00 · unframed https://buy.stripe.com/00waEZ1wlblC5Fm3KH2wU01
Christmas: last order date 9 December (from 10 Dec the homepage bar and Christmas block, the order form's posted formats and /gift point to the digital file and vouchers; all hide after 25 Dec). From 17 Dec the home hero leads with the voucher and the digital file (blocks #hx / #hn in index.html; back to normal by itself on 26 Dec).
Gift vouchers (9 Nov): framed £89 https://buy.stripe.com/28EcN74IxdtKebS2GD2wU03 · unframed £39 https://buy.stripe.com/6oUdRb0shfBSffW1Cz2wU04
(pages /gift and /redeem; on sale all year: the Christmas blocks on /gift were removed 31 Dec and /terms §9 says so). Frame colour: black by default; white or natural on request (inbox stores ship_json.frame_colour, Prodigi gets it).
Unframed A3 ships ROLLED in a cardboard tube via Evri (no flat option at A3). Reece (20 Nov): "it didn't come out too bad", move to thicker
paper and offer unframed to agents. From 20 Nov ALL unframed (site, vouchers, Etsy, agents) prints on GLOBAL-HPR-A3; copy says "heavyweight
308gsm cotton art paper (Hahnemühle Photo Rag), sent rolled in a sturdy tube". Prodigi support was asked about flat shipping (supplier_mail events).
**Agent unframed option LIVE 20 Nov** (Reece said yes to £39; AGENT_UNFRAMED=true in ops/src/pricing.js): profit £17.34 on Photo Rag
(framed £75 → £23.34). Approve reply carries both links; /pay/<order>/unframed creates a fresh £39 Stripe Checkout (metadata product=unframed);
payForProof uses metadata.product (amount <= £40 only as fallback). agents.html shows both prices.
**Free office samples from 20 Nov 17:00 UTC** (pricing.js SAMPLE_SWITCH_AT; previews created earlier keep the free framed offer): unframed and
free, or framed for £30 via /pay/<preview>/framed (Stripe Checkout, metadata kind=sample_upgrade → source agent-sample, counts as a sample,
no AGENCY10, not a "paying agency"). "yes, framed" replies get the £30 link; plain "yes"/"unframed" prints unframed free.
Sample cap: Reece 20 Nov 16:33 "increase in samples approved" → FREE_SAMPLES_CAP 9 (2 framed used + 7 unframed ≈ £152, the money that
was earmarked for 3 more framed), plus 1 per paying agency as before.
Stripe restricted key "House Almanac ops" (rk_live…R4Pw) has Checkout Sessions: Write + Payment Links: Write since 20 Nov (Reece signed in to the
House Almanac Stripe login in Chrome and asked me to do it). Payment links still use Stripe's own confirmation page; switching to /thanks
redirects (POST /admin/stripe/link-redirects) would also fire the "Purchase" tag, so make that action secondary first (double counting).
Fixed 20 Nov: office-preview orders (external_ref 'preview-<email>') are treated as unpaid when an agency pays for them.
All 6 Etsy listing descriptions updated 20 Nov: unframed = 308gsm Hahnemühle Photo Rag, rolled; framed = 200gsm EMA (copy in marketing/etsy_listing.md).

## Systems
- Website: `site/` → Cloudflare Worker `housealmanac-web` (static assets), custom domains housealmanac.co.uk + www.
  Deploy: push to GitHub `main` — Workers Builds deploys the site automatically (root `/`, uses `wrangler.jsonc`). No manual upload needed.
- Payments: Stripe (account "House Almanac"), dashboard.stripe.com. Orders show under Transactions; custom fields carry the address, move-in year and message.
- Printing: Prodigi dashboard (dashboard.prodigi.com), card on file. Upload the print JPG (3508×4961, 300 dpi).
- Domain/DNS/email routing: Cloudflare account reeceegan02@gmail.com.
- Old worker `housealmanac-site` is retired (no domains); can be deleted.
- **Sending email**: the ops worker sends from hello@ (Cloudflare Email Service, Workers Paid $5/mo). For a one-off email, POST /admin/send
  on housealmanac-ops (fields: to, subject, text, html, cc, bcc, attachments, fromName; BCC to hello@ by default).
  Attachments must reach the Email Service as bytes (Uint8Array): base64 strings were sent as text, so attachments up to 10 Nov 10:30 UTC
  didn't open. sendMail converts strings; prints are also shown in the email body (inlineImage) with a view-online link. The old `housealmanac-mail`
  worker is no longer used.
  Replies arrive at hello@ → ops worker (acts on them). Since 18 Nov (Reece's wish) only mail meant for Reece is forwarded to his Gmail:
  our own emails addressed To hello@ (weekly update, ACTION NEEDED, Decision, agent emails to him) and any email the handler fails on.
  Everything external is archived in KV FILES as mail-<date>-<rand>.eml for 180 days; BCC copies of outgoing mail are logged only.
  HTML emails get a designed signature (mail.js signatureHtml, logo site/email-mark.png) from the "Best wishes,\nReece…" sign-off.
- **No AI mentions** (Reece, 18 Nov): not on the website, emails or pitches. Exceptions: the Etsy listing keeps a one-line disclosure
  (Etsy requires it), the privacy policy lists "research and drafting software" as a processor category, and if anyone sincerely asks,
  the inbox answers honestly (kb.js) — never deny it.
- Etsy shop: HouseAlmanac (Reece's Etsy account, signed in in Chrome). Listing copy in `marketing/etsy_listing.md`. 6 active listings since 18 Nov:
  the original plus copies angled at first home, housewarming, Christmas gift for parents, then-and-now map art, and leaving home
  (same product, variations and photos; different titles, tags and first line). New listings cost $0.20 each (needs Reece's yes).
  **3 more live since 3 Dec (Reece's yes), 9 active in all**: Then & Now 4631361041 (SKU HA-THENNOW, same three questions as the classic),
  Where You Grew Up 4631362897 (SKU HA-GREWUP, extra optional question "Who grew up there, and in which years?"), Our Story 4631373482
  (SKU HA-OURSTORY, questions: names + message, Place 1, Place 2, Place 3, colour style). Made as copies of 4613244307 in the listing editor
  (/listing-editor/copy/<id>); photos marketing/mockups/<key>_0*.jpg. Etsy Ads switched itself on for all three (same US$5/day cap).
  Still only the two original Format options (Unframed A3 £39, Framed A3 £89) on every Etsy listing: A2 and frame-colour options not added yet.
  Editor notes: question titles must be typed (a scripted value leaves Done disabled); instructions max 120 characters.
  No Etsy order has yet come through for the new listings, so the SKU → edition mapping in etsy.js is untested against a real receipt.
  Reece's Meta ad accounts keep getting banned, so no Meta ads.
- Google Ads: account 498-155-5331 created 18 Nov (Reece asked me to set it up in Chrome) under his Google login, payments profile
  "reece egan-sheath" (Individual, UK), GBP, Postpay, bank account ••50 added by Reece 18 Nov (verification pending: only he can verify).
  Campaign "House history prints - Search UK" (id 24485609945) published 18 Nov: Search only, UK presence, Maximise clicks max CPC £0.80,
  campaign TOTAL budget £280 hard cap, 18 Nov–23 Dec, AI Max/auto assets off, 15 keywords, 22 negatives, 1 RSA, 4 sitelinks, 4 callouts.
  Bank ••50 verified 18 Nov; ad APPROVED and campaign SERVING (learning) 18 Nov 14:49. Never link the BICS (NW) Business Profile Google offers.
  Billing in practice: automatic payments to Visa ••5781 (£57.50 in Nov incl. £50 threshold charge 25 Nov; £46.80 on 1 Dec; next 1 Jan or at £100).
  Log spend from Billing → Summary (net cost to 4 Dec £130.62).
  **3 Dec: second ad group "Our Story - where we met maps"** → /our-story landing page, made by the monitor script from AD_GROUPS in
  ops/src/ads.js (Reece: "you are in charge"). Shares the £280 total, no extra spend. Confirmed 3 Dec 14:48 UTC: second ad live and APPROVED, no script
  errors (the report reads ads before the creation step, so a new ad shows one run later). Stop rule agreed with Reece's remit: £280 spent with no sale
  → Google Ads off in January. Reece said no to a digital listing on Etsy (3 Dec): digital stays website-only.
  **Advertiser verification** (Admin → Policy → Account), started by Reece 27 Nov: org questions + agency/client info done (he answered as an
  agency with himself as the client; disclosure reads "Ads funded by Reece Egan-Sheath", GB). Google review takes 1-10 days. EU political ads
  question answered "No" 27 Nov (Reece said yes). Only the optional "who pays for your client's ads" task is left (not needed). VERIFIED: History shows
  "Verification successful" for business, agency and client (27 Nov), checked 4 Dec. Nothing more needed.
  **Monitoring (no API keys), LIVE 18 Nov**: Google Ads script "House Almanac monitor" (Tools → Bulk actions → Scripts, id 12742311, authorised,
  Frequency: Hourly) is a 2-line loader that evals GET /ads/script.js (code in ops/src/ads.js): posts stats + search terms to POST /ads/report,
  applies commands from GET /ads/commands (negatives, pause/enable, offline conversions). Daily ops agent reviews search terms and queues negatives
  (add_ads_negatives, guarded so it can never block our keywords); status.json → google_ads (aggregates, no search terms); weekly update shows
  spend vs the £280 cap. Admin: GET /admin/ads, POST /admin/ads/command {negatives|pause|enable}, POST /admin/ads/offline {enabled}.
  **Sales tracking LIVE 18 Nov 15:10 (import route)**: Reece said yes to Google's EU user consent policy declaration. Conversion action
  "Stripe purchase (import)" (Import from clicks, Purchase, primary, every, 90 days, value from each sale, default £39). site/ads.js adds
  client_reference_id=g-<gclid> to Stripe links only for visitors who accepted cookies (tested; from 7 Dec the gclid is kept 90 days in localStorage ha_gclid after consent); ingestStripeSession records it in D1
  ad_conversions; /ads/commands lists pending ones (kv ads_offline_enabled=true); the hourly script uploads them and reports back.
  The older website-tag action "Purchase" (fires on /thanks) is also primary but never fires, because Stripe can't redirect there (restricted key
  lacks Payment Links permissions; Chrome's Stripe login is Reece's Refined Business Consulting account, never use it). If redirects are
  ever added, make "Purchase" secondary to avoid double counting.

## Automation (runs 24/7 in Cloudflare, no laptop needed)
Worker `housealmanac-ops` (code in `ops/`, deploys automatically from GitHub `main` via Workers Builds, root `/ops`).
- **Stripe order** → webhook `/stripe/webhook` → D1 `orders` row → Workflow `housealmanac-order`:
  geocode (postcodes.io + Nominatim) → street outline (Overpass) → NLS 25-inch layer probe → Land Registry sales (SPARQL, own house excluded)
  → Claude API research with web search (`ops/src/research.js`) → HTML print (`ops/src/compose.js`) → Browser Rendering 300 dpi JPG + proof
  → Claude vision check → proof emailed from hello@. Failures email "ACTION NEEDED" to hello@ (copied to Reece's Gmail).
- **Inbox**: hello@ → Email Routing → worker `email()` → copy forwarded to reeceegan02@gmail.com → Claude classifies:
  approve → Prodigi API order; changes → revised proof; cancel before approval → Stripe refund; damaged with photo → free replacement;
  agent replies → answered, free-sample orders created (cap 5), "no thanks" → opted out; general enquiries → answered.
  Anything outside policy (complaints wanting money, press, partnerships, legal, unsure) → holding reply + "ACTION NEEDED: reply to …" to hello@;
  Reece replies to that email and the worker sends his words to the customer from hello@ (only to addresses escalated in the last 14 days).
- **Agent growth engine** (`ops/src/outreach.js`, Workflow `housealmanac-outreach`): weekdays 10:00 UTC the cron starts the day's run:
  Claude web search finds estate agents area by area (AREAS: Greater Manchester first, then North West, Yorkshire, UK) → only Ltd/LLP with a
  published email verified on their own website (PECR) → follow-ups for anyone due → for each new agency (10/day week one, then 20/day,
  4 minutes apart) an **office preview**: an agent-preview order for their own office address goes through the normal pipeline (4 web searches)
  and the first email ("The history of <street>, for <agency>") carries that print as a JPG (Reece's idea, 9 Nov). No office address or failed
  check → plain intro email. Follow-up after 7 days. Reply "yes" → framed office print (free while samples last, else £75 link). Buyer prints:
  free digital proof → £75. Bounces → 'bounced'. Pause: var OUTREACH_PAUSED=true. ~25p AI cost per agency.
  Agencies emailed before 16:00 9 Nov were offered a free framed print for a buyer (office_json.offer = buyer_sample): honour it.
- **Free framed samples** (Reece, 9 Nov): 5, plus 1 more per agency that becomes a paying customer (`samplesStatus`). When none are left, agents get
  a free digital proof (source agent-proof); on approval they get the £75 agent link with ?client_reference_id=HA-…, and payment prints it.
  After every 3 over-cap sample requests hello@ gets a "Decision" email; Reece may approve more (raise FREE_SAMPLES_CAP).
- Historic map: NLS 25-inch layer, missing tiles fall back to other county layers / lower zooms, with the OS six-inch 2nd edition
  (os/6inchsecond) underneath as a backing layer, so coverage gaps never print blank. Busy streets (>80 sales): one dot per year.
- Owner's name appears only on /terms and /privacy (legal identity), not in page footers (Reece's wish, 9 Nov).
- Agent prints carry the agency logo (largest image they email, FILES logo-<domain>) and a QR code to their reviews link (kv review-<domain>).
- Agent Stripe link (£75): https://buy.stripe.com/00w14pgrf75m1p62GD2wU02
- **Agency pricing (Reece, 9 Nov): payment always up front, no invoicing, credit or payment terms.** After an agency's first paid order the
  worker emails code AGENCY10 (Stripe coupon "Returning agency discount", £10 off, only valid on the agent product) once per agency domain
  (`ops/src/agents.js`); later pay links get &prefilled_promo_code=AGENCY10 automatically.
- **Gift vouchers** (`ops/src/voucher.js`, `voucher-html.js`, Workflow `housealmanac-voucher`): a paid session from either voucher link
  (matched by payment_link id, or a custom field mentioning "voucher") → D1 `vouchers` row (code GIFT-XXXX-XXXX, 12 months) → A5 PDF via
  Browser Rendering → emailed to the buyer (cron re-sends the code as plain text if not emailed within 20 min). Recipient redeems at
  housealmanac.co.uk/redeem → POST /voucher/redeem (CORS, 8 failed codes/hour/IP) → order source 'voucher' (nothing to pay) → normal proof
  flow. Cancel before approval → voucher reactivated. Inbox: buyers can get their code resent; unused vouchers within 14 days are refunded
  automatically (Stripe refund), anything else escalates. Admin: GET /admin/vouchers, POST /admin/voucher/test {email, product, recipient}.
- **Cron every 30 min**: Prodigi tracking → "on its way" email; retry stuck orders (3 tries then alert); Stripe reconciliation (paid sessions
  with no order get created, and hello@ is warned the webhook missed them); the team's daily loop (companyCron). The Monday weekly update
  to Reece stopped on 13 Dec (investor model); POST /admin/summary {dry:true} still previews it.
- **Admin API** (header `x-admin-key` = Worker secret ADMIN_KEY; not stored anywhere — rotate it in Worker settings if you need access):
  GET /admin/orders · GET /admin/order/:id · POST /admin/order/:id/restart · POST /admin/order/:id/approve · POST /admin/test-order
  · GET|POST /admin/prospects · GET /admin/events · POST /admin/send · POST /admin/summary · POST /admin/order/:id/set (fields) · POST /admin/stripe/reconcile · POST /admin/etsy/poll
  · POST /admin/outreach/run · POST /admin/outreach/find {area} · POST /admin/outreach/preview {email} · GET /admin/samples · GET /admin/check
  A restarted order reuses its saved research (data_json); set data_json to null first to force fresh research.
- Claude API: Reece's Console org. Free $100 credit (29 Oct, to 24 Nov), $20 prepaid (bought 9 Nov), and another FREE $100 API credit granted
  21 Nov (expires 24 Dec; $0 invoice, not a purchase). Balance $151.79 on 23 Nov before the 24 Nov expiry. Auto-reload ON since 11 Dec (Reece turned it on: adds $60 when the balance falls to $10; AUTO_RELOAD=true in claude.js turns off the credit-reserve pause and low-credit warning; the $200 org monthly limit is the cap; log reload charges in the ledger from Console invoices).
  ORG MONTHLY SPEND LIMIT raised from $75 to $200 on 23 Nov (Reece said yes; $68.21 used then, resets the 1st), then to $1,200 on 14 Dec for the training camp ($87.32 used then). If it's ever hit, every API
  call fails (orders, inbox, outreach) until the 1st. Changing it charges nothing (credit is prepaid) but is an account setting: Reece's yes.
  ~$0.30 per order. The worker estimates usage (kv claude_usd_*) and emails hello@ when under ~$5 is left; top-ups need Reece's yes.
  Burn on 18 Nov: ~$6 per weekday, mostly agent office previews. Once only $6 of prepaid is left, outreach and pitches pause automatically
  (controls.js creditReserveHit) so customer orders can still be researched. After any top-up, raise PREPAID_USD in claude.js.
- Secrets (ANTHROPIC_API_KEY, PRODIGI_API_KEY, STRIPE_SECRET_KEY (restricted), STRIPE_WEBHOOK_SECRET, later ETSY_KEYSTRING/ETSY_SHARED_SECRET)
  live as **Build** secrets on housealmanac-ops (Settings → Build → Variables and secrets). Each Workers Build copies them into runtime
  secrets (`ops/scripts/sync-secrets.mjs`, run by wrangler's custom build). To rotate: change the build secret, then retry the build.
  `/health` shows true/false for each key (never the values).
- **Etsy**: CONNECTED 10 Nov 2026 (app "house-almanac-orders" approved, callback added, access allowed; /admin/check shows etsy.connected). Forwarding sale emails is no longer needed. The cron pings the API every 30 min; when the key goes
  live it emails hello@ the last two steps (add callback URL https://housealmanac-ops.reeceegan02.workers.dev/etsy/callback in the app, then
  Reece opens /etsy/connect and clicks Allow). Reece must paste ETSY_KEYSTRING + ETSY_SHARED_SECRET as Build secrets (never enter keys yourself).
  Once connected: cron pulls paid receipts → workflow → printed straight after the automatic check (the live listing offers no proof) → tracking to Etsy.
  Stopgap until then: Reece forwards Etsy's "You made a sale" email to hello@ and the inbox creates the order (external_ref etsy-<receipt>, so no duplicates later).

- **Outreach rules in code (17 Dec 2026)**: follow-ups at most 15 a day in total and one per agency ever (FOLLOWUPS_PER_DAY in outreach.js; the
  MD's decision); first emails only to records with Ltd/LLP and an address confirmed on the agency's own site (verify.js checkPublished: also
  reads encoded and Cloudflare-protected addresses and follows the site's contact links; may use the general office address the site publishes).
  Each run first re-checks up to 60 `unverified` agencies (free; 3 tries, 3 days apart; prospects.verify_*), then searches new AREAS (184; the first 84
  ran out about 14 Dec). A weekday with no first emails by 17:00 UTC → company_alerts + event outreach_zero_day. Cold email that isn't to an agency is refused
  (outbox.js coldEmailAllowed). Emails sent as "Reece Egan-Sheath | House Almanac" carry no Christmas or voucher line. Tests: test/outreach.test.mjs.
- **More emails (Reece, 29 Dec 2026: "I think we need to do more emails")**: from the 4 Jan restart perDay() never returns under
  INVESTOR_FLOOR = 30 new agencies a weekday (outreach.js; the team can go to 60, not lower; a pause still stops it). The Christmas hold
  (agent_outreach_paused) is lifted once on the first run on/after 4 Jan (KV christmas_hold_lifted). New agencies are found every day by
  agent `pool_topup` (cron 07:00-09:00 UTC, runPoolTopUp: up to 6 areas a day until the confirmed pool covers 2 days of sends; event
  pool_topup), so discovery no longer depends on the send run. findProspects asks for up to 20 agencies per area (20 searches). AREAS has
  417 England and Wales towns (about 230 added 29 Dec). company.js RULES carries the investor direction for every role.
  Same evening (Reece): "we should be doing thousands a month. There are 26k in the uk and 31k branches with 53k agencies. We should be
  emailing as many people with custom emails. Tell the MD i want a plan of action on my monthly update and that everything should be paused
  until the 4th Jan." So controls.js HOLD_UNTIL = '2027-01-04' (onHold): outreachPaused() is true, follow-ups, personal emails and
  pool_topup all stop until then (inbound replies, customer orders and the team's daily runs carry on). The MD's 4 Jan pack prompt asks
  for the plan of action (volume steps per month, finding/checking agencies at that rate, keeping each email custom, deliverability,
  cost, expected replies and payers).
- **Pool for the restart (31 Dec, action #126)**: the first pool_topup after the hold (4 Jan) searches RESTART_AREAS = 10 areas, then
  POOL_AREAS_PER_DAY = 6 a day. Every run first re-checks unverified agencies, which is free. The address check (verify.js) sends browser
  headers and gives a home page that times out or answers 403/429/5xx a second try. 'unreachable' carries its reason
  (verify_note 'unreachable: http 403'; prospects_rechecked unreachable_why). Agencies left unreachable after 3 tries got one more
  try (KV verify_retry_ua_1). The hold itself is unchanged.
- **Office sample offer (31 Dec, actions #127/#133)**: new first emails and all follow-ups offer the office print free and unframed
  only, with no £30 framing. Previews made before pricing.js FRAME_UPGRADE_END_AT (31 Dec 12:00 UTC) were offered the £30 framing,
  and those agencies still get the link if they ask (frameUpgradeOffered).
- **Test clicks (31 Dec, action #128)**: site_clicks from /live-check or target test/test-* are never counted (company.js TEST_CLICK_SQL).
  They show separately as website.test_clicks_7d_not_counted. website.home_buy_clicks_7d is real home buy clicks.
- **Personal emails to engaged agencies (21 Dec 2026, `ops/src/personal.js`)**: Sales' tool personal_agency_email sends ONE email per engaged
  agency ever, by ref (E1...): Sales writes the opening, code adds the MD-approved ask (next completion's buyer address → free proof → £75 framed /
  £39 unframed on approval; AGENCY10 only after a paid order). Guards: engaged status, Ltd/LLP on record, nothing from us in 3 days, 7 a day,
  openingProblem() (no AI, Christmas, invoices/terms, links, discounts or unentitled prices). email_sent tag 'personal' (never counted as first
  email or follow-up) + event agency_personal_email; results in scorecard sales.personal_emails (experiment personal-ask-1, judge 15 Jan).
  Sales' brief carries each engaged agency's email history (agencyHistories: our email_sent events + their emails read from the FILES mail-* archive).
  Also 21 Dec: website.web_orders_7d counts site checkouts only (source stripe; agency /pay-link payments are agency_email_link_orders_7d);
  sales.mail_auth = daily SPF/DKIM/DMARC check over DNS-over-HTTPS (verify.js mailAuth, KV mail_auth).
- **Public snapshot**: status.js strips agency names from everything but the camp section (agencyNameRe). New: website.buy_clicks_7d, outreach.emails_by_day,
  address_checks, areas, zero_days. Revenue counts office samples only when paid for (the £30 framing).
- **Checking the live site from a cloud session**: run the GitHub Action "Live site check" (site-check.yml): it clicks every buy button on the
  real site and prints where each goes and what is counted. Name a new button with `data-hit="..."` (site/ads.js).

## Agents (monitoring, maintenance, growth) — nothing depends on Reece's laptop
- Worker cron rebuilds a privacy-safe snapshot every 30 min → public https://housealmanac-ops.reeceegan02.workers.dev/status.json
  (no names/emails/addresses; scrubbed). GitHub Action `.github/workflows/ops-status.yml` copies it every 2 h into the open issue
  labelled `ops-status` ("Ops status"). Scheduled cloud sessions can only reach GitHub, so they read that issue.
- **The company team (13 Dec 2026, `ops/src/company.js`; runs in Workflow `housealmanac-agents` like the other agents)**:
  heads at 06:00 UTC (sales = estate-agent email, marketing = Google Ads + Etsy, website, ops = orders/printing/alerts), FD 06:30, MD 07:00,
  with catch-up runs if a role hasn't reported by its slot (companyCron). Each role gets its numbers (scorecard(), computed, never written
  by an agent), its targets (KV company_targets, set by the MD; seed targets until then), its open actions (D1 company_actions) and the FD's
  budget plan (KV budget_plan), acts with bounded tools, and files a report (KV report_<role>). Tools: sales set_outreach_volume (0-60,
  capped by the FD's plan); marketing add_ads_negatives, google_ads_switch (pause/enable within the £280 cap); ops restart_order,
  message_order_customer, resolve_alert; FD set_budget_plan; MD set_targets, assign_action, close_action, answer_customer,
  email_investor (monthly_pack | funding_request | owner_only, guarded); everyone request_rd / request_browser / update_action.
  Nobody can spend or move money. Forced tool calls are rejected by the model, so the loop uses auto tool choice; if a role never files
  a report, its final text is kept as the report.
  Alerts: our own emails To hello@ (ACTION NEEDED, Decision) are no longer forwarded to Reece; inbox.js stores them in D1 company_alerts
  (kind system) for Operations. Customer escalations (escalate()) go to company_alerts kind customer; the MD answers them next morning
  (the customer has a holding reply). Only subjects starting "House Almanac investor:" are forwarded to his Gmail.
  R&D = the evening reviewer + the Monday/Thursday code sessions: the MD's rd actions (status.json company.actions_open, owner rd) come
  first; a session that ships one writes "action #N" in its Log line in business/improvements.md and syncDoneFromLog closes it.
  Browser jobs (owner browser) are done by the scheduled task "House Almanac browser jobs" when the laptop and Chrome are on; they too
  write "action #N" in the Log. Claude spend per calendar month is tracked in KV claude_usd_m_YYYY-MM (the $200 org limit).
  Sales gets the engaged agencies by ref (E1…; engagedAgencies(), private), the FD the same without names (14 Dec).
  Checkouts started (website) = order-form checkouts + clicks on Stripe payment links (site/ads.js beacon → D1 site_clicks, 14 Dec).
  Dashboard: "The team" section shows targets vs actuals, today's reports and open actions. status.json `company` is the scrubbed version.
  **Investor format (Reece, 13 Dec 18:23): slides, not long emails.** "I want some visual slides maybe 4-5 ... what has happened, these are
  the changes, then 3/6/12 months outcomes, then risks/rewards/good/bad ... We are dealing with SENIOR employees. High level stuff should be
  passed. Not the workings." So the monthly pack, a funding request and any plan go as a five-slide deck (ops/src/deck-html.js + deck.js):
  1 where we are (six headline numbers computed by code, investorKpis) · 2 what happened · 3 what we're changing (owner) · 4 outcomes at
  3/6/12 months (base case, downside/upside) · 5 good/bad/rewards/risks + "needed from you". Rendered by Browser Rendering; the email has a
  two-line top (verdict, what's needed), the slides inline as pictures, the PDF attached and kept in FILES (deck-*.pdf). owner_only notes
  stay text, under 80 words. email_investor rejects text for the deck kinds.
  **Reece can reply (13 Dec 19:09: "respond to the email like back to the FD/MD with questions or anything").** Any email from his Gmail
  (FORWARD_TO) to hello@, or any reply with "House Almanac investor:" in the subject, goes to D1 investor_messages (inbox.js
  handleInvestorMail; quoted text cut) and starts agent investor_reply at once (cron catch-up after 10 min, 3 tries). The MD answers with
  the FD's numbers (company.js runInvestorReplies, tool reply_to_investor; can add a revised deck), in the same Gmail thread
  (In-Reply-To/References headers; subject "Re: House Almanac investor: ..."; the inbox forwards that prefix). It can act on what he asks
  with its normal tools only when the mail is verified as his (DKIM/DMARC pass for gmail.com in the receiving headers, senderVerified);
  otherwise it answers and assigns. Answers only ever go to hello@ → his Gmail, never to the sender. Cap 20 a day. Nothing can spend money.
  Investor plan on request: Reece asked 13 Dec for a 3/6/12-month plan from the MD and FD. company.js INVESTOR_PLAN_REQUEST (a timestamp)
  makes the cron run runInvestorPlan once: the FD files the numbers (KV investor_plan_fd), the MD emails the plan (email_investor kind
  investor_plan). For a new request, set a new timestamp and deploy.
- **Agent training camp: CLOSED 19 Dec 2026 (Reece: "close down the agent trainer and cancel any costs").** cron.js no longer runs campCron,
  so no camp ticks, papers, simulations, swaps, reviews or interviews run and it spends nothing. Do not re-enable it or build on it; the
  history below is kept for reference only (camp.js, its pages and KV/D1 data are left in place until a cleanup removes them).
  RBC OS, which read /camp/playbook, was also closed on 19 Dec.
- (Closed) **Agent training camp (14 Dec 2026, `ops/src/camp.js`).** Reece: "a camp which runs 24/7 training agents from online teaching ... a class
  reviewer ... highlight to me any special talent"; then "constant tests ... short tests and long tests and harder and easier ... before they
  get promoted they will have to do an interview with me"; budget "maybe a £1k a month"; "optimising everything so we don't need as many credits".
  Tracks: House Almanac md/fd/sales/marketing/website/ops and RBC OS pa/monthend/compliance/growth; 36 candidates (3 per role with different
  approaches, plus HA's incumbents, status live). **Constant batched testing**: cron starts Workflow agent `camp_tick` every 30 min (runs as
  steps: poll batches → ingest results 80 jobs per step → plan and submit). Jobs (D1 camp_jobs) move teach → answer → mark → done through the
  **Message Batches API (half price)** with **1-hour prompt caching** (paper cached once, read by every student and the marker). Formats rotate
  quiz (Haiku writes 5 quick questions from earlier lessons; Sonnet students; Haiku marks) / lesson (web research: courses, books, podcasts,
  interviews; 5 questions + scenario) / exam (deeper research; 10 questions + 2 scenarios); difficulty easy/medium/hard/expert. Blind
  marking /100; rating = weighted mean of the last 15 (weight = format × difficulty). D1 camp_lessons / camp_results / camp_students; KV
  camp_playbook_<track>_<role>; HA live roles read their playbook daily (company.js runRole → campBrief). D1 query budget: ~1,000 per
  invocation, so reads are bulk and writes use DB.batch (max ~340 per step in tests).
  **Any business, five skills (Reece, 15 Dec)**: "they shouldn't only be judged on House Almanac decisions ... any business i want to
  start or run ... come up with a new business or put them in RBC and have them run one of my clients"; "5 point scores plus an overall".
  Every paper is set somewhere (SETTING_CYCLE, camp_jobs/camp_lessons/camp_results.setting): home, an anonymised RBC-type client
  (CLIENTS), another UK business (OTHERS) or a new business the candidate must come up with for Reece. Each role has five skills
  (SKILLS); questions are tagged with one, the marker scores each skill tested (camp_results.skills_json); league() gives per-skill
  ratings, home vs elsewhere. The /camp page shows overall + 5 skills + elsewhere, best in class highlighted. Interview bar also needs
  4+ tests outside their own business rated 80+ and no skill (3+ readings) under 70; the pack adds a new business they'd start.
  Actually running a real RBC client is not done from here: a hired RBC candidate reaches RBC OS through /camp/playbook.
  **Camp v5 (Reece, 15 Dec 13:47: "lets do all of them other than the first one ... 5 in each group ... more groups ... target where we want
  to go ... swap the weakest every week")**: TRACKS adds `future` ("Future team", FUTURE_CONTEXT) with 14 roles: deals (M&A and fundraising),
  fpa, legal, rnd, content, crm, brand, amazon, bd, account, ai, data, hr, supply (24 roles in all). SEATS = 5 trainees per class (plus HA
  incumbents); fillSeats (tick step, 6 classes per tick, Haiku) writes new candidates shaped by the leaders and avoiding what failed.
  New formats: case (real company at a turning point; the rubric starts "WHAT ACTUALLY HAPPENED"), roleplay (3 replies each with a
  hidden-brief character, Haiku plays it; lesson=situation, scenario=character, scenarios_json=[{opening}]), drill (one candidate: missed
  questions from camp_retests, due after 6 days, max 6 open, expire 21 days, plus weakest skill; ~15% of spend). Answers carry confidence
  1-5; markers score honesty (skills_json._honesty). Every 4th paper is double-marked (m + m2) with a planted answer (__junk = vague,
  must score under 35; the __gold model-answer plant was dropped 16 Dec: bare notes, flagged correct marking); a gap over 15 or a failed plant → senior examiner m3, final = median
  (camp_marker_stats). Best answer (75+) per paper → KV camp_examples_<track>_<role> (last 5), shown to the class before each paper.
  Reece's taste: /camp page "Rate an answer" (GET/POST /camp/rate, D1 camp_ratings) → KV camp_taste_<track>_<role> (last 4) in the
  marker's prompt; agreement shown. Weekly swap (cron Monday 06:00+ UTC, weeklySwap): in each class the lowest-rated active trainee with
  10+ days and 6+ marks is retired (status retired, KV camp_swaps). Team simulations (cron Wednesday 06:00+ UTC, startSims, D1 camp_sims):
  3 teams of 4 (MD + FD/FP&A + sales/BD + marketing/content/Amazon) run a business for 6 simulated months against a game master; results
  count as format 'sim' weight 1.5 (mean of member and team score; 16 Dec recalibrated to a realistic market and an achievable goal, scored vs what competent/excellent teams would do; the first three harsh sims count 0.5). Page /camp/sims (GET /camp/sims/data, /camp/sim/<id>/data). Idea 1 (shadowing the live roles) was declined by Reece.
  **One team (Reece, 15 Dec 14:46: "I don't think we should have separate ones for RBC and House as we are training all these up to be
  useful anywhere ... merge the House Almanac and RBC into them ... on Monday we shorten them all down to the 5 people each role is
  allowed")**: TRACKS = { team } with 20 roles (AREAS: Leadership md; Finance fd, fpa, monthend (Financial controller), compliance, deals;
  Sales and marketing sales (absorbs HA sales, RBC growth, bd), account, marketing (absorbs amazon), content, crm, brand, website;
  Operations ops (absorbs supply), pa, legal, hr; Build and data rnd, ai, data). ROLE_MAP maps old track/role to the new role;
  migrateToTeam (tick seed step, once, KV camp_merged) moved students, jobs, lessons, retests and ratings and merged the playbook,
  examples, taste and camp_live KV keys into camp_*_team_<role>. Student ids keep their old prefixes (ha-md-1, rbc-pa-2). HA_ROLES (md, fd,
  sales, marketing, website, ops) still feed House Almanac's live team: campBrief reads camp_live_team_<role> and camp_playbook_team_<role>;
  incumbents (-0, status live) stay outside the five. /camp/playbook still accepts the old track=rbc&role=pa. weeklySwap: a class with more
  than 5 active trainees is cut to its best 5 (interviewees keep their seat); otherwise the weakest eligible one is swapped.
  **Design challenge (Reece, 15 Dec: "give it to some of the team to design the best one and i can pick")**: agent camp_design
  (POST /admin/agent/run {agent:'camp_design'}) has the best candidate in website, brand and data each write a full camp page (KV
  camp_design_<n>; placeholder /*CAMP_HELPERS*/ gets KEY_JS). Reece picks at /camp/designs (POST /camp/design/pick {n}); /camp serves
  KV camp_design_live, else the original, which stays at /camp/classic.
  **18 Dec (Reece: "costing me £50 a day ... learn but spend less but not hinder progress"; "let them go until failure ... 2 years or
  5 years")**: daily ceiling KV camp_daily_cap_usd (default $15) in campBudget. planJobs is need-based and fair: classes with a trainee
  under 15 marks in 14 days go first and get up to 8 papers a day, settled classes 2 (the old fixed role order starved the last ten classes:
  49 candidates had one mark, early classes 100+). Simulations (state unit 'quarter') run a quarter per turn until the business fails
  (cash < 0 or status failed), reaches its five-year goal, or 20 quarters; older turns fold into st.so_far; each member's lesson goes into
  their notebook, the team's lessons into KV camp_sim_lessons (last 12, shown to later teams). Page /camp/tests (GET /camp/tests/data):
  papers per day by format, marks per day, each candidate's marks today / 7 days / total. The chosen design gets "Tests per day" and
  "Simulations" buttons injected (designPage).
  **Simulations are the main training (Reece, 18 Dec 16:58: "make the simulations the main thing with a test after each simulation
  ends ... one of each category in so we should be running 5 simulations at a time")**: KV camp_mode (default 'sim') turns off class papers
  (drills stay). ensureSims (tick step) keeps SIM_TEAMS = 5 simulations running, each with one active trainee per role (needs 10+ roles
  free; people waiting on their post-sim test are left out). Members see their own decisions in full and the team's latest moves in short;
  the game master sees results only plus the quarter's decisions. Scoring adds `industry` (real similar businesses); each member then gets a
  'simtest' job (single student, kind = sim id, area = student id): half on their own decisions, half on similar real businesses, plus a
  scenario at their worst moment. Turns only run while the day's budget allows (b.ok). Interview bar: 8+ marks in 30 days; sims and sim
  tests count as exams.
  **Simulation runner and daily limit (18 Dec 17:04-17:05; Reece: "Can it not go faster?", "increase the limit as I want them to do a full
  simulation and the tests after every day")**: agent `sim_run` (camp.js runSimRunner/simStep, started by the cron every slot, loops ~27
  min with 3-minute sleeps) owns simulations: collects finished batches (KV camp_sim_batches), sends the next stage, keeps 5 running; the
  tick no longer sends sim stages. A quarter takes ~5-10 min at batch price. Standing daily ceiling $30 (KV camp_daily_cap_usd overrides;
  KV camp_daily_cap_usd_<date> for one day; 18 Dec = $67).
  **18 Dec 20:00 fix**: state_json was cut at 200,000 characters, which broke every simulation at quarter 8; older quarters now keep 200-character decisions (simCompact) and the state is never cut. Only the runner starts sims (the tick also did, so 10 started at once at 18:30 with people in two teams). simRepair (once, KV camp_sim_repair_1) scored sims 4-8 as 'stopped' after 8 quarters and voided 9-18.
  **Promotion only through an interview with Reece**: bar (code, interviewReady) = 12+ marked tests in 30 days incl. 3+ hard/expert and
  1+ exam, rating 85+, 8+ ahead of the rest of the class. The evening class review (camp_review, 20:00+ UTC) opens at most one interview a
  day (max 2 open): the candidate writes a pack (90-day plan, first changes, expected results at 30/90 days, scenario answers, risks, needs)
  → email "Training camp: interview <name> ..." with a link to /camp/interview/<id> (live chat with the candidate, Hire / Not yet buttons;
  D1 camp_interviews). Reply "hire"/"not yet" also works (camp_reply, verified mail only). Not yet → back to class, 14-day cooldown, his
  note goes in their notebook. Monthly MD review (first working day, 09:00+ UTC) recommends keep/swap; a swap opens an interview.
  The MD's brief: in charge, results or replacement (Reece 14 Dec).
  **Money: Reece pays separately, NOT the £2,000.** Claude org monthly limit raised to **$1,200** on 14 Dec in the Console (Reece: "1200").
  Camp cap KV camp_month_cap_usd default $1,260 (£1k); it only uses the room under the org limit after House Almanac's reservation (FD plan
  claude_month_usd_max or projected month, whichever is higher) and a 10% safety margin: about $930/month at $1,200. Spread per day and per
  tick; average cost per format learned (KV camp_cost_avg_*). Meter: KV camp_usd_m_/camp_usd_d_ (House Almanac stays claude_usd_m_).
  **Prices corrected 14 Dec** in claude.js: Sonnet 5.5 $2/$10, Haiku 5.5 $0.10/$0.50 per MTok (were $3/$15 and $1/$5, so spend was
  overestimated); cache reads 0.05x on Sonnet 5.5. Prompt caching (claude() `cache`) is on for the team loop, research and outreach.
  If the org limit changes, set KV claude_org_limit_usd. Pause: KV camp_paused=true. Page /camp (dashboard key, #k=); /camp/data;
  RBC OS: GET /camp/playbook?track=rbc&role=pa with x-camp-key = first 32 hex of HMAC-SHA256(ADMIN_KEY, 'house-almanac-camp-playbook-v1')
  (never commit it). status.json `camp`.
- **Older in-worker agents** (`ops/src/agent.js`): the daily ops agent and weekly growth agent are no longer scheduled (the team replaced
  them, 13 Dec); the improvement reviewer still runs every evening as R&D:
  - Daily ops agent 07:00 UTC: reads the snapshot; can restart stuck orders, pause/resume outreach (kv agent_outreach_paused),
    and email Reece only when he must act (once per run).
  - Weekly growth agent Mondays 07:00 UTC: estate agents only. Sets outreach per-day (kv agent_outreach_per_day, 0-40) and writes a
    short funnel note that goes into the weekly update. No web search, no pitches, no emails to Reece (since 23 Nov).
    Press/gift-guide/blogger/partner pitches are OFF (outbox.js PITCHES_ON=false; anything still queued is cancelled): 32 went out 13-23 Nov.
    Pitch text under 200 chars or "undefined" is rejected (one went out blank to a conveyancer on 23 Nov). Notes appear in the snapshot (`agents`).
  - **Improvement loop (5 Dec; Reece: "it should just be always looking", "test multiple emails and see what works")**: the reviewer
    (improveAgent, every evening 19:00 UTC) reads the last week of private evidence plus business/improvements.md and writes ranked
    fixes and experiments to kv improve_report (scrubbed) → status.json `improvement` → the Ops status issue. The Monday update carries
    "Changed last week / Fixing this week" and the email test. The scheduled task "House Almanac weekly improvements" (Mondays and
    Thursdays about 11:15 UK, fresh Claude Code session, GitHub only) ships the top items and logs every change and experiment in
    business/improvements.md. Changes nothing that costs money or needs Reece. Read the Ops status issue with the REST API
    (gh api repos/reeceegan02-stack/housealmanac/issues?labels=ops-status); gh issue list/view use GraphQL, which is blocked here.
  - **Email test (from 7 Dec)**: `ops/src/variants.js` gives each new agency version A, B or C of the office-preview first email (fixed by a
    hash of its address); stored on prospects.variant and on email_sent events (tag first/follow, variant). Follow-ups reply in the
    same thread (office_json.first_subject). Results on the dashboard ("Which agency email works best"), in the Monday update and in
    status.json outreach.email_test. Match agency emails in SQL with FIRST_SQL / FOLLOW_SQL from variants.js, not by subject.
  - Admin: POST /admin/agent/run {agent: ops|growth|improve}, GET /admin/outbox.
- **Reece's dashboard (3 Dec)**: https://housealmanac-ops.reeceegan02.workers.dev/dashboard#k=<key> (ops/src/dashboard.js + dashboard.html;
  after editing the .html run `python3 ops/scripts/build-dashboard.py`). Key = first 32 hex of HMAC-SHA256(ADMIN_KEY, 'house-almanac-dashboard-v1'),
  so rotating ADMIN_KEY revokes the link; never commit the key. The page keeps the key in that browser, so /dashboard works after the first visit.
  Live from D1: revenue, spend (ledger.csv copied into D1 every 6 h by metrics.js), agencies and their status, emails per day, agency replies,
  orders, Google Ads per day (kv ads_report), website page views (cookieless beacon in site/ads.js → POST /hit, from 3 Dec), Etsy listing views (daily).
- Code fixes still need a Claude Code session (scheduled cloud sessions were blocked by a permission check on 9 Nov; Reece can enable one).
  Such a session reads the `ops-status` issue (only GitHub is reachable), fixes code, pushes. `ops/outbox.json` is a code-level outbox too.
- Repo is PUBLIC (visibility can't be changed from here): keep it free of personal data; customer data stays in D1/KV only.

## Manual fallback runbook (only if the automation is down)
1. Stripe → Transactions for new paid orders. 2. Research the street (sources for every fact). 3. Build the print with `pipeline/` (render300.py, 3508x4961).
4. Check it. 5. Email the proof from hello@. 6. On approval, order from Prodigi (GB, GLOBAL-CFP-A3 or GLOBAL-FAP-A3, Standard). 7. Log in `business/ledger.csv`.

## Repo layout
- `ops/` cloud operations worker · `site/` website · `pipeline/` print templates and render scripts · `marketing/` mockups, Etsy listing, ad copy · `business/` pricing model, ledger, prospects.

## Budget tracker (£2,000 all-in, from 9 Nov 2026)
Spent to 17 Dec: £533.27 in business/ledger.csv (£481.61 to 14 Dec plus £51.66 for the framed office print HA-1Q2X5E, which the agency paid £30 towards) (adds Google Ads 5-14 Dec £74.10 and Etsy Ads 3-13 Dec £46.33 to the £361.18 to 11 Dec) (Claude top-up 11 Dec £50, domain £4.10, test print £15.48, Cloudflare £3.90/mo, Claude credit £18.60, samples 1-3 £124.26,
Etsy £14.22 incl. £9.99 charged after the 2 Dec refund and 3 new listings £0.45, Google Ads £130.62 to 4 Dec). Revenue: £30 (that office print, 15 Dec; the first order, £39 Etsy, was refunded 2 Dec: Northern Ireland).
Claude: free $100 API credit to 24 Dec + $20 prepaid; top-up ($100, approved 18 Nov) not bought; next check 3 Dec. Org spend limit $200/month.
Committed: 6 more free unframed samples × £21.66; Etsy Ads US$10/day to 31 Dec, set 7 Dec (Reece's yes 5 Dec, max ~£205; it spent US$23.91 in its first ~12 days, ~US$2/day, of the US$5 cap; the 31 Dec switch-off task logs the actual spend); Google Ads up to £280 total to 23 Dec.
Claude top-up: about £50 (~$60) bought by Reece 11 Dec; PREPAID_USD raised to 174, so agency outreach, the email test and the nightly review resume (paused 8-11 Dec by the credit reserve). Auto-reload turned on by Reece the same day ($60, about £48, each time the balance falls to $10): Claude can now cost up to $200 (~£160) a month.
Keep this line current; the weekly growth agent recomputes it from business/ledger.csv.
