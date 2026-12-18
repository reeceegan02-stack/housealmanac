# House Almanac: improvement log

The improvement loop, set up on 5 Dec 2026 (Reece: "it should just be always looking"):
1. **Every evening, 19:00 UTC**: the reviewer inside the ops worker (`improveAgent` in `ops/src/agent.js`) reads the last week's
   evidence (inbox decisions, escalations, print checks, agency replies, the email test, Google Ads, website and Etsy views, orders)
   and this file. It writes a ranked list of fixes and experiments to `status.json` → `improvement` (the "Ops status" issue).
2. **Monday 09:00 UTC**: Reece's weekly update says what changed last week, the email test so far, and what's being fixed.
3. **Mondays and Thursdays, about 11:15 UK time**: a scheduled Claude Code session takes the MD's R&D actions first (status.json
   company.actions_open, owner rd), then the reviewer's items, ships them, and records them below with "action #N" so the MD sees them done.

Rules: one line per change, with the evidence and the number to watch. No personal data (the repo is public): no names,
emails, addresses or agency names. Order IDs are fine.

## Running experiments
Format: name · change · metric that judges it · started · judge on (date or sample size) · result.

- **agency-first-email-1** · three versions of the first email to agencies, chosen from each agency's address (`ops/src/variants.js`;
  version on `prospects.variant` and on the email_sent event): A the original, B short with one ask, C a curiosity subject
  ("What <street> looked like around 1900") and the reviews benefit · positive replies (interested, replied, sample under way, paid)
  per 100 first emails, and "no thanks" per 100 · started 7 Dec 2026 (first Monday run) · judge at 100 first emails per version
  (about 3 weeks at 35 a day). Baseline before the test: about 2 positive per 100. At that rate 100 per version only shows a big
  difference, so extend rather than call it early. Results: dashboard "Which agency email works best", status.json outreach.email_test.

- **christmas-digital-1** · from 10 Dec the homepage bar and Christmas block, the order form (posted formats) and the gift page
  point last-minute buyers to the digital file (emailed within hours) and vouchers · digital orders and vouchers sold 10–24 Dec
  (before: none ever) · started 7 Dec 2026 (switches on 10 Dec) · judge 27 Dec 2026; the copy hides itself after Christmas.

- **home-christmas-hero-1** · the home page leads with the gift voucher and the £19 digital file instead of the framed print, with a voucher
  button fixed at the bottom on phones; /gift has a Christmas section · checkouts_started_7d and clicks by button (website.buy_clicks_7d) ·
  started 17 Dec 2026 · judge 26 Dec, when it switches itself off. Baseline: 57 home views, 0 buy clicks in 7 days. With so few visitors any
  click is a signal, not proof. Overlaps christmas-digital-1: judge the two together.

- **followup-january-1** · agency follow-ups ask for buyers completing "in January" instead of "soon" (all versions alike, so the A/B/C test
  stays fair) · positive replies per 100 follow-ups · started 18 Dec 2026 (first send) · judge after 100 follow-ups. Baseline: 0 replies
  since 8 Dec.

## Backlog (ranked; the reviewer's list comes first, then these)
1. **Personal emails to engaged agencies** (actions 22, 33 and 35): a tool Sales can use by ref (E1...), one ask, MD approves the wording.
   Evidence: 7 engaged, 4 office prints made, 0 paid buyer prints.
2. **Etsy listings.** Evidence: views on the 9 listings, no paid Etsy order apart from the refunded one. Compare views and favourites
   by listing each week; improve the title and first photo of the weakest listings (free; new listings cost $0.20 and need Reece).

## Log (newest first)
- 2026-12-17 · action #34 · All four parts live: three agent faults fixed, follow-ups capped at 15 a day in code, cold email other than to agents refused and logged, 8-10 Dec explained. The 32 press and partner pitches went out 13-23 Nov, before the rule; none since, the queue is empty. Watch: agent_errors_2d (new) = 0, follow-ups <= 15 a day.
- 2026-12-17 · action #20 · Agent faults: camp_tick fixed 14 Dec and the review's list crash fixed 15 Dec (neither has recurred); investor_plan rewritten 13 Dec and sent. New today: the 16 Dec review ran out of room before its findings, so findings now come early and a cut-off report is retried. agent_errors_7d can't reach 2 by 18 Dec (it counts 11-14 Dec until 21 Dec), so use agent_errors_2d.
- 2026-12-17 · action #31 · Follow-ups: hard cap of 15 a day in total however often the job runs, longest waiting first, one per agency ever (checked against the sent log). Tested. 27 fall due on 18 Dec: 15 go that day, the rest the next weekday.
- 2026-12-17 · action #24 · Zero-send days: 8, 9 and 10 Dec were the Claude credit reserve holding new agencies back until the 11 Dec top-up; 8 Dec also had no follow-ups, as they only kept going from 9 Dec. 14-17 Dec sent 11, 5, 1 and 7 because confirmed agencies ran out. Follow-ups use no Claude credit and don't count against the 15 new agencies. Not done: the E1 date conflict (goes with the E1 and E3 history in action 35).
- 2026-12-17 · action #41 · Follow-up cap live. First emails and follow-ups are counted apart by day (sales.emails_by_day_7d, outreach.emails_by_day), with a new weekdays_without_first_emails_7d; the old measure counts follow-ups too and now covers whole days. Held: 151 unverified, none emailed. Every send needs Ltd/LLP on the record and the address confirmed on the agency's own site.
- 2026-12-17 · action #1 · Why sends ran low: the list of 84 areas was used up (99 searches done, so it was repeating and finding agencies we already had), and the address check missed protected or encoded addresses. Added 100 areas in England and Wales, a better check, and a free daily re-check of up to 60 unverified agencies. A weekday with 0 first emails now raises an alert at 17:00. Variant totals are lower than first emails because the plain intro email isn't in the test. Watch: first_emails_7d >= 40, outreach.address_checks.
- 2026-12-17 · action #32 · Send list: first emails only go to records with Ltd/Limited/LLP and an address confirmed on the agency's own website; each keeps its source, date, legal form and the page. Anything else goes on hold automatically. Opted-out and bounced agencies are never picked. No phone numbers are used, so no TPS check applies. Test counts today: A 24, B 17, C 25.
- 2026-12-17 · action #28 · 8 and 10 Dec: credit reserve, see action 24; no customer email depends on that job. Proof-check failures: HA-18733P (14 Dec, source line cut off) and HA-453B30 (17 Dec, map in the wrong place), both made during that morning's agency run; a failed check means the agency gets the plain intro with no picture.
- 2026-12-17 · action #40 · Agent-preview orders are only ever created by the outreach job, for an agency's own office and sent to that agency's published address, so by design none is a customer (read from the code; a session can't open the records). The 5 test orders match the five print checks of 3 Dec, which email nobody.
- 2026-12-17 · action #2 · Agency emails: the three first-email versions had no Christmas wording and the sample offer follows the right dates (unframed free or £30 framed from 20 Nov, framed free before). But the signature under every agency email carried a Christmas and voucher line: removed. Follow-ups now ask for buyers completing in January (until 25 Jan). Test versions unchanged. Watch: positive_replies_7d.
- 2026-12-17 · action #3 · Home page leads with the gift voucher, then the £19 digital file; the framed print is a text link with "will arrive after Christmas"; voucher button fixed at the bottom on phones. Returns to normal by itself on 26 Dec. Also fixed: text touched the screen edge on phones. Evidence: 57 home views, 0 buy clicks in 7 days. Watch: checkouts_started_7d.
- 2026-12-17 · action #5 · /gift has a "Still time for Christmas" banner and section with both vouchers, 12-month validity and the redeem link, plus "How do they get their print?"; the outdated 9 December line is gone. There is no separate housewarming page. Watch: vouchers sold by 25 Dec (0 so far).
- 2026-12-17 · action #19 · Live and checked today on the real site, desktop and phone (GitHub Action "Live site check"): every button works, goes to the right place and is counted. Named buttons: hero-voucher, hero-digital, hero-print-framed, sticky-voucher, prices-voucher, prices-digital, gift-xmas-framed, gift-xmas-unframed, gift-digital, agents-proof, home-agents-email. /agents has the January line.
- 2026-12-17 · action #39 · Tracking works: a test click reached the counter (page /live-check, ignore it), so the zeros are real: visitors weren't clicking. Checkouts started = the stripe-* names plus order-form checkouts; the named buttons show which one was used. The £19 file goes to /order with digital already chosen. No page errors. Clicks are in status.json website.buy_clicks_7d.
- 2026-12-17 · action #46 · HA-1Q2X5E: £30 was paid (15 Dec; only a Stripe payment sets that amount; the exact time is in Stripe). Finance showed £0 because all office samples were left out; paid ones now count (revenue £30, 1 paid order). It is a £30 framing option, not a £75 buyer print. The FD now sees the ledger line by line. Logged the £30 and its Prodigi cost (£51.66, quote): a loss of about £22.
- 2026-12-17 (code session) · The public snapshot now strips agency names an agent writes by mistake. Stale "Etsy Ads US$10 a day" notes corrected (paused 14 Dec, action 7), which is why the team kept asking. Left for Monday 21 Dec: actions 22, 33 and 35 (one bounded tool for personal emails to engaged agencies, with the MD approving the wording), 25 (SPF, DKIM and DMARC) and 47 (judge on the first re-check numbers).
- 2026-12-16: Team simulations: page /camp/sims (month by month decisions, results, scoring; linked from the camp page). Recalibrated the game master (realistic market, achievable goal, score vs what competent/excellent teams would do; sim weight 2 → 1.5); the first three sims (scores 27-30 under the harsh setup) now count 0.5.
- 2026-12-16: Camp marking checks: dropped the "good" planted answer (built from the teacher's bare model-answer notes; markers rightly scored it 12-55 vs real candidates 73-91, so 18 of 22 papers were wrongly flagged). The vague planted answer was caught on every paper (0-3/100) and stays. Admin GET /admin/camp/markers shows per-paper plant scores.
- 2026-12-15: Training camp design challenge: Website, Brand and Dashboards leaders each design the camp page; Reece picks at /camp/designs (original at /camp/classic).
- 2026-12-15: Training camp: House Almanac, RBC and Future team merged into one team of 20 roles (Reece's request); Monday's swap cuts any class over five to its best five.
- 2026-12-15: Fixed the nightly improvement reviewer crash (14 Dec: a list field came back as text).
- 2026-12-15: Training camp v5: Future team track (14 new roles), 5 trainees per class, real case studies, role-plays, personal drills on missed questions and weakest skill, honesty score, double marking with planted answers and a senior tie-break, best answers shared, Reece's rate-an-answer card, weekly swap of the weakest, weekly team simulations.
- 2026-12-15: Training camp: papers now set in any business (home, RBC-type clients, other UK businesses, a new business the candidate invents); five skill scores per role plus overall and an 'elsewhere' rating on /camp; interview bar needs proof it travels (Reece's request).
- 2026-12-14 · Camp v2: constant testing through the Batch API (half price) with 1-hour prompt caching; quizzes, lessons and exams at four
  difficulty levels; promotion only after an interview with Reece (pack + live chat page + Hire/Not yet). Prompt caching added to the team
  loop, research and outreach. Claude prices corrected (Sonnet 5.5 $2/$10, Haiku 5.5 $0.10/$0.50): the spend meter was overstating cost.
- 2026-12-14 · Agent training camp live (ops/src/camp.js): 10 roles, 36 candidates, web-researched lessons, tests and scenarios, blind
  marking, notebooks and playbooks; class reviewer with talent emails and a monthly MD keep/swap recommendation (Reece decides).
  The live House Almanac roles now read their camp playbook, and the MD's brief says results or replacement. Paid separately by Reece.
- 2026-12-14 · action #7 · Etsy Ads PAUSED (MD decision; Reece said go ahead). Numbers before the pause: last 30 days 3,134 views, 62 clicks,
  1 order (the refunded Belfast one), US$57.90 spend, ROAS 0.92; 1-14 Dec 2,776 views, 57 clicks, 0 orders, US$54.90; Etsy Ads cost £46.33
  (incl. VAT) for clicks 3-13 Dec, now in the ledger. Titles/tags checked (see action 14). NOT added: the voucher/£19-file line pointing Etsy
  buyers to housealmanac.co.uk, because Etsy's rules forbid steering buyers off Etsy to buy (risks the shop). Also logged Google Ads to 14 Dec:
  net £204.72 in total, campaign paused, £0.42 unbilled.
- 2026-12-14 · action #14 · Etsy titles and tags: all 9 already used 13 tags with the gift terms asked for. Removed "Christmas" from 2 titles and
  the outdated "Order by 9 December" block from all 9 descriptions; swapped 3 Christmas tags and 1 weak tag (history of my house, house
  history print, parents anniversary). Old and new wording in marketing/etsy_listing.md.
- 2026-12-14 · action #4 · Buy clicks counted: the Stripe payment links (framed, unframed, vouchers, agent) leave the site at once,
  so checkouts_started only ever counted the order form. site/ads.js now beacons clicks on Stripe links, /order and /gift (page,
  button, day; no visitor data) into D1 site_clicks; website.checkouts_started_7d = form checkouts + Stripe link clicks, and
  buy_clicks_7d breaks it down by page and button. No separate Stripe link is needed for the £19 file: the order form makes its own
  Stripe Checkout, so /order?f=digital (or /order#digital) is the direct route; until Christmas /order lists the digital file first,
  and its note says how to print it (A3/A2 in a print shop, A4 at home). Not added: "Valid 90 days" (the link doesn't expire) and
  "instant" (it takes a few hours). Evidence: 98 views, 0 checkouts started, 0 errors in 7 days. Watch: checkouts_started_7d >= 2.
- 2026-12-14 · action #12 · Agent errors: both repeating causes were fixed on 13 Dec (empty replies retried with up-front thinking
  off; the investor plan rewritten and sent as a deck at 19:00; the review ran at 19:02). Added diagnostics: the nightly review logs
  agent_warning (stop reason, length, block types, output tokens) when it answers without its tool or with no findings (the 13 Dec
  report had none), shown in problems_7d. The 9 old errors age out of the 7-day count by 20 Dec. Watch: agent_errors_7d, new ones only.
- 2026-12-14 · action #13 · Engaged agencies for Sales: company.js engagedAgencies() gives the Head of Sales each engaged agency
  (status, email version, first emailed, our emails, replies, prints made, follow-up date) with a ref E1, E2… for reports (names stay
  private); the FD gets the same list without names or towns. Watch: Sales' ranked list on 16 Dec. Sales still has no tool to email an
  agency personally; follow-ups remain the automatic sequence.
- 2026-12-14 (code session) · Also found: the zero first-email days 8-11 Dec were the Claude credit reserve (outreach runs logged
  credit_paused, target 0) until the 11 Dec top-up; 8 Dec has no run logged at all. Today's run started 11 of the 15 set, with
  140 found agencies still unverified. Left for Thursday: zero-send alert and the Christmas wording in agency emails.
- 2026-12-13 · Reece can reply to any investor email (or email hello@ from his Gmail) and the MD and FD answer in the same thread within
  minutes; they act on instructions only when the email is verified as his. Every deck now says "just reply".
- 2026-12-13 · Investor emails are now a five-slide deck (Reece: too long, wants high-level slides, not the workings): ops/src/deck-html.js,
  deck.js; plan re-sent as slides; monthly pack, funding request and plan all use it.
- 2026-12-13 · Fix: long replies came back empty (the model's thinking counts towards the reply limit, so the investor plan and the
  nightly review spent it all thinking). claude.js retries an empty max_tokens reply once with up-front thinking off; long writes get
  16,000 tokens. Investor plan re-issued.
- 2026-12-13 · Company team set up (Reece: investor only; MD and FD run the company): daily heads (sales, marketing, website, ops), FD
  and MD with targets, actions and reports (ops/src/company.js); alerts and customer escalations go to the team, not Reece; Monday
  email replaced by a monthly investor pack. R&D: ship the MD's rd actions first and write "action #N" in the Log line when done.
- 2026-12-10 (code session) · No reviewer report (status.json `improvement` is null: the Claude credit reserve pauses the review,
  as it does new agency emails; follow-ups still go out). Worked from the status snapshot instead. Shipped one fix:
  - The 7 Dec forced tool call broke the proof check: from 11:22 that day every check failed with a 400 from the API about
    tool_choice type "tool" (3 office previews fell back to plain intro emails). Strict orders (Christmas digital files, Etsy)
    would have been held. The API client now retries once with tool_choice auto (test: ops/test/claude.test.mjs); the
    improvement review had the same problem and gets the same fallback. Watch: "vision check unavailable" in qa_7d (target 0)
    and the first digital order reaching file_sent.
  Email test frozen at 6/6/6 first emails while outreach waits for a credit top-up (Reece: "not yet"); left running.
  Google Ads: £174 of £280, 224 clicks, still no sale; the ad copy lives in Google Ads (needs a browser), so no change here.
- 2026-12-07 (code session) · Improvement review had no report: the 10:01/10:06 failures were before the forced-tool fix went
  live (10:38), so it should report tonight at 19:00. Shipped three things:
  - Proof check answers through a forced tool call (as the review now does). Evidence: 2 checks in the week to 7 Dec failed with
    "No JSON in model reply", which holds strict orders (Etsy, digital) and turns an office preview into a plain intro email.
    Watch: "vision check unavailable" in qa_7d (target 0).
  - Christmas copy after the 9 Dec cut-off points to the digital file and vouchers (see Running experiments). Watch: digital
    orders 10–24 Dec.
  - Google Ads click id kept 90 days in the browser once cookies are accepted (site/ads.js, privacy page updated), so a sale
    made on another page or a later visit still reaches Google. Watch: ad_sales.n in status.json.
  Email test: 13 first emails so far (5/5/3), far from the 100-per-version judge point; left running.
- 2026-12-07 · Improvement review fixed (forced tool call for its report; agent failures now logged as agent_error; catch-up run
  when there's no report in 26 hours; skipped when the Claude credit reserve is reached). Etsy Ads budget raised to US$10/day.
- 2026-12-05 · Email test started for agency first emails (three versions, see Running experiments); the reviewer now runs every
  evening and code sessions ship on Mondays and Thursdays (Reece: "always looking", "test multiple emails and see what works").
- 2026-12-05 · Weekly improvement loop set up (reviewer Sundays, code session Mondays, lines in the Monday update).
- 2026-12-04 · Inbox: approving a complimentary print for a press contact now sends the free full-size file (one wrongly went
  to Reece as a decision); new wording for the personal message now counts as a change to the print (one reply was missed);
  repeated place names in the print's top label are dropped ("Tarvin · Tarvin" → "Tarvin"). Watch: escalations to Reece per week.
- 2026-12-03 · Private live dashboard for Reece; three new prints (Where You Grew Up, Then & Now, Our Story), digital files and A2;
  Our Story ad group; three new Etsy listings. Watch: orders by edition and format.
- 2026-12-01 · Orders outside England and Wales are stopped at once with a ready-to-send buyer message (the first order was in
  Northern Ireland and stalled for a day). Watch: address problems per week.
- 2026-12-18: Camp: $15/day ceiling and need-based, fair test planning (last ten classes had been starved); simulations run by quarter until failure, goal or 5 years, with lessons carried forward; new /camp/tests page (tests per day and per candidate).
- 2026-12-18: Camp: simulations are now the main training: 5 at a time, one trainee per role in each, running until failure, goal or 5 years; a personal test after each (own decisions + similar real businesses); class papers off (drills stay).
- 2026-12-18: Camp: simulation runner (a stage every 3 minutes instead of every 30, same batch price); daily ceiling $30 so a full round of five simulations plus tests can finish each day (Reece's yes); 18 Dec ceiling $67.
