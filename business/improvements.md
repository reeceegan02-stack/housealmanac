# House Almanac: improvement log

The improvement loop, set up on 5 Dec 2026 (Reece: "it should just be always looking"):
1. **Every evening, 19:00 UTC**: the reviewer inside the ops worker (`improveAgent` in `ops/src/agent.js`) reads the last week's
   evidence (inbox decisions, escalations, print checks, agency replies, the email test, Google Ads, website and Etsy views, orders)
   and this file. It writes a ranked list of fixes and experiments to `status.json` → `improvement` (the "Ops status" issue).
2. **Monday 09:00 UTC**: Reece's weekly update says what changed last week, the email test so far, and what's being fixed.
3. **Mondays and Thursdays, about 11:15 UK time**: a scheduled Claude Code session takes the top items, ships them, and records them below.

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

## Backlog (ranked; the reviewer's list comes first, then these)
0. **Note (7 Dec):** the improvement review failed on 6-7 Dec (missing import, then free-text replies with no JSON). Both are fixed:
   it now returns its report through a forced tool call (`submit_review` in agent.js), and failures log `agent_error`. No need to
   rework it; if `improvement` is still empty, it's because the Claude credit reserve pauses the review along with outreach.
1. **Google Ads with no sales.** Evidence: about 155 clicks and £130 by 4 Dec with no sale tracked. Check that sales from ad clicks
   would actually be recorded through the new order form (/order → /buy keeps the click id), then work on the landing page for the
   top search terms (housewarming and new home gifts). Stop rule (agreed): £280 spent with no sale → Google Ads off in January.
2. **Etsy listings.** Evidence: views on the 9 listings, no paid Etsy order apart from the refunded one. Compare views and favourites
   by listing each week; improve the title and first photo of the weakest listings (free; new listings cost $0.20 and need Reece).

## Log (newest first)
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
