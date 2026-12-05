# House Almanac: improvement log

The weekly improvement loop, set up on 5 Dec 2026:
1. **Sunday 19:00 UTC**: the reviewer inside the ops worker (`improveAgent` in `ops/src/agent.js`) reads the week's evidence
   (inbox decisions, escalations, print checks, agency replies, Google Ads, website and Etsy views, orders) and this file.
   It writes a ranked list of fixes and experiments to `status.json` → `improvement`, which reaches the "Ops status" issue.
2. **Monday 09:00 UTC**: Reece's weekly update says what changed last week and what's being fixed this week.
3. **Monday about 11:15 UK time**: a scheduled Claude Code session takes the top items, ships them, and records them below.

Rules: one line per change, with the evidence and the number to watch. No personal data (the repo is public): no names,
emails, addresses or agency names. Order IDs are fine.

## Running experiments
Format: name · change · metric that judges it · started · judge on (date or sample size) · result.

_None yet._

## Backlog (ranked; the reviewer's list comes first, then these)
1. **Agency first email, A/B test.** Evidence: about 280 agencies emailed since 9 Nov, 6 replied or interested, 3 free samples
   sent, none has paid. Send two versions of the first email to alternate new agencies (a different subject line and a shorter
   opening that leads with the free office sample) and record the version on the prospect and on the email_sent event.
   Judge on positive replies (interested, office print yes, sample details) per 100 first emails, after 100 per version.
2. **Google Ads with no sales.** Evidence: about 155 clicks and £130 by 4 Dec with no sale tracked. Check that sales from ad clicks
   would actually be recorded through the new order form (/order → /buy keeps the click id), then work on the landing page for the
   top search terms (housewarming and new home gifts). Stop rule (agreed): £280 spent with no sale → Google Ads off in January.
3. **Etsy listings.** Evidence: views on the 9 listings, no paid Etsy order apart from the refunded one. Compare views and favourites
   by listing each week; improve the title and first photo of the weakest listings (free; new listings cost $0.20 and need Reece).

## Log (newest first)
- 2026-12-05 · Weekly improvement loop set up (reviewer Sundays, code session Mondays, lines in the Monday update).
- 2026-12-04 · Inbox: approving a complimentary print for a press contact now sends the free full-size file (one wrongly went
  to Reece as a decision); new wording for the personal message now counts as a change to the print (one reply was missed);
  repeated place names in the print's top label are dropped ("Tarvin · Tarvin" → "Tarvin"). Watch: escalations to Reece per week.
- 2026-12-03 · Private live dashboard for Reece; three new prints (Where You Grew Up, Then & Now, Our Story), digital files and A2;
  Our Story ad group; three new Etsy listings. Watch: orders by edition and format.
- 2026-12-01 · Orders outside England and Wales are stopped at once with a ready-to-send buyer message (the first order was in
  Northern Ireland and stalled for a day). Watch: address problems per week.
