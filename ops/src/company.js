// The company team (Reece, 13 Dec 2026): "THE MD should be setting the targets and holding agents accountable and working
// with them to hit the targets... It should be one continuous loop. I should be used as an investor. I've provided 2k: the only
// time you should be contacted is for the monthly update and if you need more than the 2k. Everything else sits with the MD and FD.
// Whatever direction they think the company needs to take is what should happen."
//
// The loop, every day (UTC):
//   06:00  department heads check their own numbers against the MD's targets, act with their own levers, work their open
//          actions, and file a report: sales (estate-agent email), marketing (Google Ads + Etsy), website, operations.
//   06:30  the finance director checks spend against the £2,000, the Claude monthly limit and runway, sets the budget plan
//          (including the most new agencies a day the money allows) and files a report.
//   07:00  the managing director reads the scorecard and every report, sets or changes targets, assigns actions with owners
//          and due dates, chases overdue ones, changes direction where something isn't working, and queues code work for
//          R&D (the Monday/Thursday Claude Code sessions) and browser work. On the first working day of the month the MD writes
//          the investor pack, the only regular email to Reece; the MD may also email him if the company needs more than £2,000.
//   19:00  R&D (the improvement reviewer in agent.js) reviews the evidence; its findings reach the MD next morning.
// Agents have bounded tools only: none of them can spend money or move it. Anything that needs a new charge on Reece's card goes
// into the investor pack's spend list, for his yes.
import { claude, MODELS, AUTO_RELOAD, parseJson } from './claude.js';
import { DECK_SCHEMA, cleanDeck, money } from './deck-html.js';
import { campBrief } from './camp.js';
import { kvGet, kvSet, logEvent, BRAND } from './util.js';
import { buildStatus, scrub } from './status.js';
import { adsDetailForAgent, queueNegatives, negativesReply, adsAdminCommand, ADS_CAP_GBP } from './ads.js';
import { emailTestResults, FIRST_SQL, FOLLOW_SQL, POSITIVE } from './variants.js';
import { sendMail } from './mail.js';
import { KB } from './kb.js';
import { startOrderWorkflow } from './orders.js';
import { outreachPaused, outreachPerDayOverride } from './controls.js';
import { FOLLOWUPS_PER_DAY } from './outreach.js';
import { hasLegalForm, mailAuth } from './verify.js';
// Buy clicks that are ours, not visitors' (action #128): the Live site check's made-up page /live-check and any target named test.
export const TEST_CLICK_SQL = `page = '/live-check' OR target = 'test' OR target LIKE 'test-%'`;
import { agencyHistories, sendPersonalAgencyEmail, personalResults, PERSONAL_PER_DAY } from './personal.js';

export const BUDGET_GBP = 2000;           // Reece's investment, all-in (9 Nov 2026)
export const CLAUDE_MONTHLY_LIMIT_USD = 200; // org monthly spend limit in the Claude Console (every API call fails above it)
export const OUTREACH_MAX_PER_DAY = 60;     // hard ceiling on new agencies a day (deliverability)
// Reece asked on 13 Dec 2026 15:43 UK: "have the MD and FD send me an email now with a 3/6/12 month investor plan. Sales/costs/marketing etc".
// The cron starts runInvestorPlan once for this request (a new request = a new timestamp here).
// 15:43 request: sent 17:34 as a long email. 18:23 Reece: too long, wants 4-5 slides, high level, no workings → re-sent as a deck.
export const INVESTOR_PLAN_REQUEST = '2026-12-13T18:50:00Z';
const PLAN_SAME_REQUEST = [INVESTOR_PLAN_REQUEST]; // sent for any of these = done
const ROLES_DEPT = ['sales', 'marketing', 'website', 'ops'];
export const ROLES = [...ROLES_DEPT, 'fd', 'md'];
const TITLES = { md: 'Managing Director', fd: 'Finance Director', sales: 'Head of Sales (estate agents)', marketing: 'Head of Marketing (Google Ads and Etsy)',
  website: 'Head of Website', ops: 'Head of Operations (orders, printing, customer service)', rd: 'R&D (code changes, done twice a week)', browser: 'Browser jobs (done when a session with Chrome runs)' };

const month = (d = new Date()) => d.toISOString().slice(0, 7);
const iso = (daysAgo) => new Date(Date.now() - daysAgo * 86400e3).toISOString();
const r2 = (x) => Math.round((Number(x) || 0) * 100) / 100;

// ---------- scorecard: the numbers every role is judged on (computed, never written by an agent) ----------
export async function scorecard(env) {
  const all = async (sql, ...b) => (await env.DB.prepare(sql).bind(...b).all()).results;
  const one = async (sql, ...b) => (await env.DB.prepare(sql).bind(...b).first()) || {};
  const s7 = iso(7), s30 = iso(30);

  // Sales: estate-agent email
  // A weekday counts as covered when agency emails (first emails or follow-ups) actually went out that day.
  const daily = await all(`SELECT substr(at, 1, 10) AS day, sum(CASE WHEN ${FIRST_SQL} THEN 1 ELSE 0 END) AS first, sum(CASE WHEN ${FOLLOW_SQL} THEN 1 ELSE 0 END) AS follow
    FROM events WHERE kind = 'email_sent' AND json_extract(detail, '$.to') NOT LIKE '%housealmanac.co.uk%' AND at >= ? GROUP BY day ORDER BY day`, s7.slice(0, 10)); // whole days: a window starting mid-morning used to drop that day's 10:00 emails
  const ranOn = new Set(daily.filter(d => (d.first || 0) + (d.follow || 0) > 0).map(d => d.day));
  const firstOn = new Set(daily.filter(d => (d.first || 0) > 0).map(d => d.day));
  let weekdays = 0, missed = 0, missedFirst = 0;
  for (let i = 1; i <= 7; i++) { const d = new Date(Date.now() - i * 86400e3); if (d.getUTCDay() % 6 === 0) continue; weekdays++; if (!ranOn.has(d.toISOString().slice(0, 10))) missed++; if (!firstOn.has(d.toISOString().slice(0, 10))) missedFirst++; }
  const sent = await one(`SELECT sum(CASE WHEN ${FIRST_SQL} THEN 1 ELSE 0 END) AS first, sum(CASE WHEN ${FOLLOW_SQL} THEN 1 ELSE 0 END) AS follow
    FROM events WHERE kind = 'email_sent' AND json_extract(detail, '$.to') NOT LIKE '%housealmanac.co.uk%' AND at >= ?`, s7);
  const pros = Object.fromEntries((await all(`SELECT status, count(*) n FROM prospects GROUP BY status`)).map(r => [r.status, r.n]));
  const emailed = Object.entries(pros).filter(([k]) => !['new', 'unverified', 'preview_pending', 'send_failed'].includes(k)).reduce((t, [, n]) => t + n, 0);
  const engaged = POSITIVE.reduce((t, k) => t + (pros[k] || 0), 0);
  const replies7 = await all(`SELECT json_extract(detail, '$.intent') AS intent, count(*) n FROM events WHERE kind = 'agent_mail' AND at >= ? GROUP BY intent`, s7);
  const positiveIntents = ['interested', 'office_print_yes', 'sample_with_details', 'free_print_request', 'question', 'enquiry'];
  const samples = await one(`SELECT count(*) n FROM orders WHERE source = 'agent-sample'`);

  const recheck7 = await one(`SELECT sum(json_extract(detail, '$.checked')) checked, sum(json_extract(detail, '$.verified')) confirmed, sum(json_extract(detail, '$.not_on_site')) not_on_site,
    sum(json_extract(detail, '$.unreachable')) unreachable FROM events WHERE kind = 'prospects_rechecked' AND at >= ?`, s7);

  // Orders and revenue. Office samples count only when paid for (framed for £30, action #46): the free ones have amount 0.
  const paidWhere = `source NOT IN ('agent-preview', 'test', 'partner-proof') AND status NOT IN ('cancelled', 'refunded') AND coalesce(amount_pence, 0) > 0`;
  const rev = await one(`SELECT count(*) n, round(coalesce(sum(amount_pence), 0) / 100.0, 2) gbp FROM orders WHERE ${paidWhere}`);
  const rev30 = await one(`SELECT count(*) n, round(coalesce(sum(amount_pence), 0) / 100.0, 2) gbp FROM orders WHERE ${paidWhere} AND created_at >= ?`, s30);
  const bySource30 = await all(`SELECT source, count(*) n FROM orders WHERE ${paidWhere} AND created_at >= ? GROUP BY source`, s30);
  const payingAgencies = (pros.customer || 0);

  // Marketing: Google Ads (hourly report) and Etsy (listing stats)
  let ads = null;
  try { const r = JSON.parse(await kvGet(env, 'ads_report') || 'null'); if (r) {
    const tot = { spend: 0, clicks: 0, conv: 0 }, last7 = { spend: 0, clicks: 0, conv: 0 };
    for (const d of r.days || []) { tot.spend += +d.cost || 0; tot.clicks += +d.clicks || 0; tot.conv += +d.conversions || 0;
      if (d.date >= s7.slice(0, 10)) { last7.spend += +d.cost || 0; last7.clicks += +d.clicks || 0; last7.conv += +d.conversions || 0; } }
    ads = { spend_total_gbp: r2(tot.spend), cap_gbp: ADS_CAP_GBP, clicks_total: tot.clicks, sales_total: tot.conv, spend_7d_gbp: r2(last7.spend), clicks_7d: last7.clicks, sales_7d: last7.conv,
      cost_per_click_gbp: tot.clicks ? r2(tot.spend / tot.clicks) : null, report_at: r.at };
  } } catch { /* none yet */ }
  const etsyNow = await all(`SELECT listing_id, title, views, favourites FROM etsy_listing_stats WHERE day = (SELECT max(day) FROM etsy_listing_stats)`);
  const etsyThen = Object.fromEntries((await all(`SELECT listing_id, views, favourites FROM etsy_listing_stats WHERE day = (SELECT min(day) FROM etsy_listing_stats WHERE day >= ?)`, s7.slice(0, 10))).map(r => [r.listing_id, r]));
  const etsyViews7 = etsyNow.reduce((t, r) => t + Math.max(0, (r.views || 0) - (etsyThen[r.listing_id]?.views ?? r.views ?? 0)), 0);
  const etsyFavs7 = etsyNow.reduce((t, r) => t + Math.max(0, (r.favourites || 0) - (etsyThen[r.listing_id]?.favourites ?? r.favourites ?? 0)), 0);
  const etsyOrders30 = await one(`SELECT count(*) n FROM orders WHERE source = 'etsy' AND created_at >= ? AND status NOT IN ('cancelled', 'refunded')`, s30);

  // Website
  const views7 = await one(`SELECT coalesce(sum(n), 0) n FROM page_views WHERE day >= ?`, s7.slice(0, 10));
  // Checkouts started = order-form checkouts (buy_checkout) + clicks on a Stripe payment link (framed, unframed, vouchers, agent):
  // the payment links go straight to Stripe, so before 14 Dec (action #4) they were never counted.
  const formCheckouts7 = await one(`SELECT count(*) n FROM events WHERE kind = 'buy_checkout' AND at >= ?`, s7);
  // Our own test clicks (the Live site check's /live-check>test click) are kept in site_clicks but never counted (action #128).
  const clicks7 = await all(`SELECT page, target, sum(n) n FROM site_clicks WHERE day >= ? AND NOT (${TEST_CLICK_SQL}) GROUP BY page, target ORDER BY n DESC LIMIT 12`, s7.slice(0, 10)).catch(() => []);
  const testClicks7 = await one(`SELECT coalesce(sum(n), 0) n FROM site_clicks WHERE day >= ? AND (${TEST_CLICK_SQL})`, s7.slice(0, 10)).catch(() => ({ n: 0 }));
  const homeBuyClicks7 = clicks7.filter(c => c.page === '/' && !String(c.target).startsWith('form-')).reduce((t, c) => t + (c.n || 0), 0);
  const stripeClicks7 = clicks7.filter(c => String(c.target).startsWith('stripe-')).reduce((t, c) => t + (c.n || 0), 0);
  const checkouts7 = { n: (formCheckouts7.n || 0) + stripeClicks7 };
  // Order-form funnel (action #99): clicks on the form's steps (site/order.html) and the £19 digital checkouts on their own.
  const formSteps7 = await all(`SELECT target, sum(n) n FROM site_clicks WHERE day >= ? AND page = '/order' AND target LIKE 'form-%' GROUP BY target`, s7.slice(0, 10)).catch(() => []);
  const fstep = (pre) => formSteps7.filter(c => String(c.target).startsWith(pre)).reduce((t, c) => t + (c.n || 0), 0);
  const digitalCheckouts7 = await one(`SELECT count(*) n FROM events WHERE kind = 'buy_checkout' AND detail LIKE '%"format":"digital"%' AND at >= ?`, s7);
  const digitalRouteClicks7 = clicks7.filter(c => c.target === 'order-digital').reduce((t, c) => t + (c.n || 0), 0);
  const checkoutErr7 = await one(`SELECT count(*) n FROM events WHERE kind = 'buy_checkout_error' AND at >= ?`, s7);
  // Action #49 (21 Dec): only website checkouts (source 'stripe': order form and the site's payment links) are web orders. Agency
  // payments come from /pay links in emails (agent-paid, partner-paid, agent-sample: the £30 framing of HA-1Q2X5E on 15 Dec), never the site.
  const webPaid7 = await one(`SELECT count(*) n FROM orders WHERE ${paidWhere} AND source = 'stripe' AND created_at >= ?`, s7);
  const emailLinkPaid7 = await one(`SELECT count(*) n FROM orders WHERE ${paidWhere} AND source IN ('agent-paid', 'partner-paid', 'agent-sample') AND created_at >= ?`, s7);
  const topPages = await all(`SELECT path, sum(n) views FROM page_views WHERE day >= ? GROUP BY path ORDER BY views DESC LIMIT 6`, s7.slice(0, 10));

  // Operations
  const stuck = await one(`SELECT count(*) n FROM orders WHERE status IN ('new', 'researching', 'revising') AND updated_at < ? AND source NOT IN ('test')`, iso(3 / 24));
  const attention = await one(`SELECT count(*) n FROM orders WHERE status = 'needs_attention'`);
  const escal7 = await one(`SELECT count(*) n FROM events WHERE kind = 'email_sent' AND json_extract(detail, '$.to') = ? AND json_extract(detail, '$.subject') LIKE 'ACTION NEEDED%' AND at >= ?`, BRAND.from, s7);
  const agentErr7 = await one(`SELECT count(*) n FROM events WHERE kind = 'agent_error' AND at >= ?`, s7);
  const agentErr2 = await one(`SELECT count(*) n FROM events WHERE kind = 'agent_error' AND at >= ?`, iso(2));
  const agentErrLast = await one(`SELECT max(at) at FROM events WHERE kind = 'agent_error'`);
  const errors7 = await one(`SELECT count(*) n FROM events WHERE kind LIKE '%error%' AND kind != 'agent_error' AND at >= ?`, s7);
  // Which kind of order the failed checks were on (actions #100/#109/#115). A failed check never emails a proof: the order is
  // held (needs_attention) or, for an agency office preview, the agency gets the plain intro email without the print.
  const qaFailBySource7 = await all(`SELECT coalesce(o.source, 'none') source, count(*) n FROM events e LEFT JOIN orders o ON o.id = e.order_id WHERE e.kind = 'qa' AND (e.detail LIKE '%"ok":false%' OR e.detail LIKE '%unavailable%') AND e.at >= ? GROUP BY 1`, s7).catch(() => []);
  const qaFailSinceFix = await one(`SELECT count(*) n FROM events WHERE kind = 'qa' AND detail LIKE '%"ok":false%' AND at >= '2026-12-24T18:00:00Z'`);
  const qaFail7 = await one(`SELECT count(*) n FROM events WHERE kind = 'qa' AND (detail LIKE '%"ok":false%' OR detail LIKE '%unavailable%') AND at >= ?`, s7);
  const alertsOpen = await one(`SELECT count(*) n, sum(CASE WHEN at < ? THEN 1 ELSE 0 END) old, sum(CASE WHEN kind = 'customer' THEN 1 ELSE 0 END) customers FROM company_alerts WHERE status = 'open'`, iso(1));

  // Finance
  const ledger = await one(`SELECT round(coalesce(sum(CASE WHEN type = 'cost' THEN amount_gbp END), 0), 2) spent FROM ledger`);
  const ledger28 = await one(`SELECT round(coalesce(sum(CASE WHEN type = 'cost' THEN amount_gbp END), 0), 2) spent FROM ledger WHERE date >= ?`, iso(28).slice(0, 10));
  const claudeMonth = r2(await kvGet(env, `claude_usd_m_${month()}`));
  const dayOfMonth = new Date().getUTCDate(), daysInMonth = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() + 1, 0)).getUTCDate();
  const spent = Number(ledger.spent) || 0;
  const weeklyBurn = r2((Number(ledger28.spent) || 0) / 4);

  return {
    at: new Date().toISOString(),
    sales: {
      first_emails_7d: sent.first || 0, follow_ups_7d: sent.follow || 0, weekdays_without_outreach_7d: missed, weekdays_without_first_emails_7d: missedFirst, follow_ups_max_per_day: FOLLOWUPS_PER_DAY, weekdays_7d: weekdays, emails_by_day_7d: daily,
      outreach_paused: await outreachPaused(env), per_day_setting: await outreachPerDayOverride(env),
      agencies_emailed_total: emailed, agencies_engaged_total: engaged, positive_per_100_total: emailed ? r2(100 * engaged / emailed) : null,
      positive_replies_7d: replies7.filter(r => positiveIntents.includes(r.intent)).reduce((t, r) => t + r.n, 0),
      no_thanks_7d: replies7.filter(r => ['not_interested', 'unsubscribe'].includes(r.intent)).reduce((t, r) => t + r.n, 0),
      samples_total: samples.n || 0, paying_agencies: payingAgencies, unverified_found: pros.unverified || 0, ready_to_email: pros.new || 0, // unverified are never emailed until their address is confirmed on their own site
      address_checks_7d: recheck7,
      email_test: await emailTestResults(env).catch(() => null),
      personal_emails: await personalResults(env).catch(() => null),
      mail_auth: await mailAuth(env).then(({ at, spf, dkim, dmarc, error }) => ({ at, spf: spf?.ok ?? null, dkim: dkim?.ok ? dkim.selectors : false, dmarc: dmarc?.ok ? dmarc.policy : false, error })).catch(e => ({ error: e.message })), // action #25: SPF/DKIM/DMARC, checked daily // one-to-one asks to engaged agencies (personal.js, from 21 Dec)
    },
    marketing: { google_ads: ads, etsy_views_7d: etsyViews7, etsy_favourites_7d: etsyFavs7, etsy_orders_30d: etsyOrders30.n || 0, etsy_listings: etsyNow.length,
      etsy_ads_note: 'Etsy Ads were paused in Shop Manager on 14 Dec (action 7: US$57.90 in 30 days, 62 clicks, 1 refunded order). Spend to 13 Dec is in the ledger. Its screens can only be read in a browser' },
    website: { page_views_7d: views7.n || 0, checkouts_started_7d: checkouts7.n || 0, form_checkouts_7d: formCheckouts7.n || 0, stripe_link_clicks_7d: stripeClicks7, home_buy_clicks_7d: homeBuyClicks7, test_clicks_7d_not_counted: testClicks7?.n || 0, buy_clicks_7d: clicks7.map(c => ({ page: c.page, target: c.target, n: c.n })), checkout_errors_7d: checkoutErr7.n || 0,
      order_form_7d: { digital_route_clicks: digitalRouteClicks7, form_started: fstep('form-start'), pay_pressed: fstep('form-submit-'), pay_pressed_digital: fstep('form-submit-digital'), sent_back_invalid: fstep('form-invalid'), checkouts: formCheckouts7.n || 0, digital_checkouts: digitalCheckouts7.n || 0, counted_from: '2026-12-28' },
      web_orders_7d: webPaid7.n || 0, agency_email_link_orders_7d: emailLinkPaid7.n || 0, top_pages_7d: topPages },
    ops: { stuck_over_3h: stuck.n || 0, needs_attention: attention.n || 0, escalations_to_reece_7d: escal7.n || 0, agent_errors_7d: agentErr7.n || 0, agent_errors_2d: agentErr2.n || 0, last_agent_error_at: agentErrLast.at || null,
      other_errors_7d: errors7.n || 0, proof_check_failures_7d: qaFail7.n || 0,
      proof_check_failures_7d_by_source: Object.fromEntries(qaFailBySource7.map(r => [r.source, r.n])), proof_check_failures_since_24dec_fix: qaFailSinceFix.n || 0,
      failed_proofs_note: 'By code a failed check is never emailed: customer orders are held as needs_attention with an ACTION NEEDED alert; agency office previews send the plain intro without the print (workflow.js finish, test/blank.test.mjs). A failure count above 0 means the check caught a bad print, not that one went out.',
      alerts_open: alertsOpen.n || 0, alerts_open_over_24h: alertsOpen.old || 0, customers_waiting: alertsOpen.customers || 0 },
    finance: {
      budget_gbp: BUDGET_GBP, spent_gbp: r2(spent), left_gbp: r2(BUDGET_GBP - spent), spent_last_28d_gbp: r2(ledger28.spent), weekly_burn_gbp: weeklyBurn,
      runway_weeks: weeklyBurn > 0 ? r2((BUDGET_GBP - spent) / weeklyBurn) : null,
      revenue_gbp: rev.gbp || 0, paid_orders: rev.n || 0, revenue_30d_gbp: rev30.gbp || 0, paid_orders_30d: rev30.n || 0, paid_by_source_30d: bySource30,
      claude_usd_this_month: claudeMonth, claude_monthly_limit_usd: CLAUDE_MONTHLY_LIMIT_USD,
      claude_usd_month_forecast: dayOfMonth ? r2(claudeMonth / dayOfMonth * daysInMonth) : null, claude_auto_reload: AUTO_RELOAD,
      note: 'spent_gbp comes from business/ledger.csv (copied every 6 h); Google Ads is logged when billed, so the ads report runs ahead of the ledger',
    },
  };
}

// Pull a value from the scorecard by path, e.g. 'sales.first_emails_7d' or 'marketing.google_ads.sales_total'.
const pick = (card, path) => String(path).split('.').reduce((o, k) => (o == null ? undefined : o[k]), card);
export function grade(card, targets) {
  return (targets || []).map(t => {
    const v = pick(card, t.metric);
    let rag = 'grey';
    if (typeof v === 'number' && Number.isFinite(Number(t.value))) {
      const goal = Number(t.value), ok = t.op === '<=' ? v <= goal : v >= goal;
      const near = t.op === '<=' ? v <= goal * 1.2 + 0.5 : v >= goal * 0.8;
      rag = ok ? 'green' : near ? 'amber' : 'red';
    } else if (typeof v === 'boolean') rag = (String(v) === String(t.value)) ? 'green' : 'red';
    return { ...t, actual: v ?? null, rag };
  });
}

// Starting targets, until the MD sets its own on its first run.
const SEED_TARGETS = [
  { owner: 'sales', metric: 'sales.weekdays_without_outreach_7d', op: '<=', value: 0, why: 'agency emails must go out every weekday' },
  { owner: 'sales', metric: 'sales.first_emails_7d', op: '>=', value: 150, why: 'about 30 new agencies a weekday' },
  { owner: 'sales', metric: 'sales.positive_replies_7d', op: '>=', value: 3, why: 'replies are the lead indicator for paying agencies' },
  { owner: 'marketing', metric: 'marketing.google_ads.sales_total', op: '>=', value: 1, why: 'first ad sale before the £280 cap is reached' },
  { owner: 'marketing', metric: 'marketing.etsy_views_7d', op: '>=', value: 300, why: 'Etsy reach while Etsy Ads runs' },
  { owner: 'website', metric: 'website.checkouts_started_7d', op: '>=', value: 3, why: 'visitors starting to buy' },
  { owner: 'website', metric: 'website.checkout_errors_7d', op: '<=', value: 0, why: 'no broken checkouts' },
  { owner: 'ops', metric: 'ops.stuck_over_3h', op: '<=', value: 0, why: 'no stuck orders' },
  { owner: 'ops', metric: 'ops.alerts_open_over_24h', op: '<=', value: 0, why: 'every alert and customer escalation dealt with within a day' },
  { owner: 'ops', metric: 'ops.agent_errors_7d', op: '<=', value: 0, why: 'every agent run must work' },
  { owner: 'fd', metric: 'finance.claude_usd_month_forecast', op: '<=', value: 170, why: 'stay under the $200 Claude monthly limit with room for orders' },
  { owner: 'fd', metric: 'finance.left_gbp', op: '>=', value: 0, why: 'stay inside the £2,000' },
  { owner: 'md', metric: 'finance.paid_orders_30d', op: '>=', value: 3, why: 'the company needs paying customers' },
];
export async function getTargets(env) {
  try { const t = JSON.parse(await kvGet(env, 'company_targets') || 'null'); if (t?.targets?.length) return t; } catch { /* seed */ }
  return { set_at: null, set_by: 'seed', note: 'Starting targets until the MD sets its own.', targets: SEED_TARGETS };
}
export async function getBudgetPlan(env) {
  try { return JSON.parse(await kvGet(env, 'budget_plan') || 'null') || {}; } catch { return {}; }
}

// ---------- alerts: customer escalations and system alerts the team handles (they used to go to Reece) ----------
async function openAlerts(env, kind) {
  return (await env.DB.prepare(`SELECT id, at, kind, from_email, subject, body, order_id, suggestion FROM company_alerts WHERE status = 'open' ${kind ? 'AND kind = ?' : ''} ORDER BY id LIMIT 25`)
    .bind(...(kind ? [kind] : [])).all()).results.map(a => ({ ...a, body: String(a.body || '').slice(0, 2500), suggestion: String(a.suggestion || '').slice(0, 1500) }));
}

// ---------- actions: who does what by when ----------
// Action #13 (14 Dec): the engaged agencies (positive statuses), with how far each has got, for the Head of Sales and the FD.
// PRIVATE: it holds agency names. Each gets a reference (E1, E2…) for reports, which end up in the public status issue.
export async function engagedAgencies(env) {
  const q = async (sql, ...b) => (await env.DB.prepare(sql).bind(...b).all()).results;
  const rows = await q(`SELECT email, agency, company, area, status, variant, last_contact, followup_due, notes FROM prospects
    WHERE status IN (${POSITIVE.map(() => '?').join(',')}) ORDER BY rowid LIMIT 15`, ...POSITIVE);
  const out = [];
  for (const [i, p] of rows.entries()) {
    const first = await env.DB.prepare(`SELECT min(at) at, count(*) n FROM events WHERE kind = 'email_sent' AND json_extract(detail, '$.to') = ?`).bind(p.email).first();
    const replies = await q(`SELECT at, json_extract(detail, '$.intent') intent FROM events WHERE kind = 'agent_mail' AND json_extract(detail, '$.agency') = ? ORDER BY id DESC LIMIT 5`, p.agency || '');
    const orders = await q(`SELECT id, source, status, product, created_at FROM orders WHERE email = ? AND source LIKE 'agent%' ORDER BY created_at DESC LIMIT 5`, p.email);
    out.push({ ref: `E${i + 1}`, email: p.email, agency: p.agency, town: p.area, status: p.status, variant: p.variant || null, ltd_or_llp_on_record: hasLegalForm(p),
      first_emailed: first?.at ? first.at.slice(0, 10) : null, our_emails: first?.n || 0, last_contact: p.last_contact ? String(p.last_contact).slice(0, 10) : null,
      follow_up_due: p.followup_due ? String(p.followup_due).slice(0, 10) : null,
      replies: replies.map(r => ({ at: String(r.at).slice(0, 10), intent: r.intent })),
      prints: orders.map(o => ({ order: o.id, kind: o.source, status: o.status, product: o.product, at: String(o.created_at || '').slice(0, 10) })),
      notes: String(p.notes || '').slice(0, 200),
      personal_email_sent: (await env.DB.prepare(`SELECT substr(min(at), 1, 10) at FROM events WHERE kind = 'email_sent' AND json_extract(detail, '$.tag') = 'personal' AND lower(json_extract(detail, '$.to')) LIKE ?`).bind('%@' + String(p.email).split('@')[1].toLowerCase()).first())?.at || null });
  }
  return out;
}

async function openActions(env, owner) {
  const rows = (await env.DB.prepare(`SELECT id, created_at, owner, title, detail, due, status, updated_at, result, created_by FROM company_actions
    WHERE status IN ('open', 'in_progress', 'blocked') ${owner ? 'AND owner = ?' : ''} ORDER BY due, id LIMIT 60`).bind(...(owner ? [owner] : [])).all()).results;
  const today = new Date().toISOString().slice(0, 10);
  return rows.map(r => ({ ...r, overdue: r.due && r.due < today }));
}
export async function actionsSummary(env) {
  const open = await openActions(env);
  const done7 = (await env.DB.prepare(`SELECT id, owner, title, result, updated_at FROM company_actions WHERE status = 'done' AND updated_at >= ? ORDER BY id DESC LIMIT 20`).bind(iso(7)).all()).results;
  return { open, done_7d: done7 };
}

// ---------- tools ----------
const S = (x, n) => scrub(x, n); // anything an agent writes can reach the public snapshot
const TOOLS = {
  submit_report: {
    def: { name: 'submit_report', description: 'File your report for today (call once, at the end). It goes to the MD (and, for the MD, into the company record).',
      input_schema: { type: 'object', required: ['rag', 'summary'], properties: {
        rag: { type: 'string', enum: ['green', 'amber', 'red'], description: 'your area overall against its targets' },
        summary: { type: 'string', description: '2-4 sentences, numbers first: where you are against target and why' },
        did: { type: 'array', items: { type: 'string' }, description: 'what you changed today' },
        next: { type: 'array', items: { type: 'string' }, description: 'what you will do next' },
        needs: { type: 'array', items: { type: 'string' }, description: 'what you need from the MD or another team (decisions, budget, code changes)' } } } },
    async run(env, a, ctx) {
      const rep = { role: ctx.role, at: new Date().toISOString(), rag: ['green', 'amber', 'red'].includes(a.rag) ? a.rag : 'amber', summary: S(a.summary, 700),
        did: (a.did || []).slice(0, 8).map(x => S(x, 240)), next: (a.next || []).slice(0, 8).map(x => S(x, 240)), needs: (a.needs || []).slice(0, 6).map(x => S(x, 240)) };
      await kvSet(env, `report_${ctx.role}`, JSON.stringify(rep));
      ctx.reported = true;
      return 'Report filed.';
    },
  },
  update_action: {
    def: { name: 'update_action', description: 'Update one of your open actions: progress, done (with the result), or blocked (with what is blocking it).',
      input_schema: { type: 'object', required: ['id', 'status', 'note'], properties: { id: { type: 'integer' }, status: { type: 'string', enum: ['in_progress', 'done', 'blocked'] }, note: { type: 'string' } } } },
    async run(env, { id, status, note }, ctx) {
      const row = await env.DB.prepare('SELECT owner, status FROM company_actions WHERE id = ?').bind(id).first();
      if (!row) return 'No such action.';
      if (ctx.role !== 'md' && row.owner !== ctx.role) return `Action ${id} belongs to ${row.owner}, not you.`;
      await env.DB.prepare('UPDATE company_actions SET status = ?, result = ?, updated_at = ? WHERE id = ?').bind(status, S(note, 400), new Date().toISOString(), id).run();
      return `Action ${id} is now ${status}.`;
    },
  },
  request_rd: {
    def: { name: 'request_rd', description: 'Ask R&D for a code change (copy, emails, pages, prompts, logic, dashboard). R&D works on Mondays and Thursdays; the MD sets priority. Be specific: what to change, why, and the number it should move.',
      input_schema: { type: 'object', required: ['title', 'detail'], properties: { title: { type: 'string' }, detail: { type: 'string' }, due: { type: 'string', description: 'YYYY-MM-DD' } } } },
    async run(env, a, ctx) { return addAction(env, { owner: 'rd', title: a.title, detail: a.detail, due: a.due, by: ctx.role }); },
  },
  request_browser: {
    def: { name: 'request_browser', description: 'Ask for a job that needs a browser (Etsy listing copy, photos or options; reading Etsy Ads or Google Ads screens). Done when a session with Chrome runs. Never a purchase or a budget increase: those go to the MD for the investor pack.',
      input_schema: { type: 'object', required: ['title', 'detail'], properties: { title: { type: 'string' }, detail: { type: 'string' } } } },
    async run(env, a, ctx) {
      if (/\b(buy|purchase|top.?up|increase (the )?budget|raise (the )?budget|pay)\b/i.test(`${a.title} ${a.detail}`)) return 'Rejected: spending goes to the MD for the investor pack, not to a browser job.';
      return addAction(env, { owner: 'browser', title: a.title, detail: a.detail, by: ctx.role });
    },
  },
  set_outreach_volume: {
    def: { name: 'set_outreach_volume', description: `Set new estate agencies emailed per weekday (0-${OUTREACH_MAX_PER_DAY}), or pause/resume. The FD's budget plan caps it. Each new agency costs about $0.50 of Claude credit.`,
      input_schema: { type: 'object', required: ['reason'], properties: { per_day: { type: 'integer' }, paused: { type: 'boolean' }, reason: { type: 'string' } } } },
    async run(env, { per_day, paused, reason }, ctx) {
      const plan = await getBudgetPlan(env);
      const cap = Math.min(OUTREACH_MAX_PER_DAY, Number.isFinite(plan.outreach_max_per_day) ? plan.outreach_max_per_day : OUTREACH_MAX_PER_DAY);
      let note = '';
      if (Number.isFinite(per_day)) {
        const v = Math.max(0, Math.min(cap, per_day));
        if (v !== per_day) note = ` (capped at ${cap} by the FD's budget plan)`;
        await kvSet(env, 'agent_outreach_per_day', String(v));
      }
      if (typeof paused === 'boolean') await kvSet(env, 'agent_outreach_paused', String(paused));
      await logEvent(env, null, 'agent_outreach_set', { by: ctx.role, per_day, paused, reason: S(reason, 200) });
      return `Outreach now paused=${await outreachPaused(env)}, per_day=${(await outreachPerDayOverride(env)) ?? 'default'}${note}.`;
    },
  },
  add_ads_negatives: {
    def: { name: 'add_ads_negatives', description: 'Add negative keywords to the Google Ads campaign (applied within the hour). For search terms with no intent to buy a house print or gift. A guard rejects anything that would block our own keywords. Max 10 per run.',
      input_schema: { type: 'object', required: ['negatives', 'reason'], properties: { negatives: { type: 'array', items: { type: 'object', required: ['text', 'match'], properties: { text: { type: 'string' }, match: { type: 'string', enum: ['BROAD', 'PHRASE', 'EXACT'] } } } }, reason: { type: 'string' } } } },
    async run(env, { negatives, reason }, ctx) {
      const room = 10 - (ctx.negs || 0);
      if (room <= 0) return 'Limit of 10 negatives per run reached.';
      const list = (negatives || []).slice(0, room); ctx.negs = (ctx.negs || 0) + list.length;
      const r = await queueNegatives(env, list, reason, ctx.role);
      return negativesReply(r);
    },
  },
  google_ads_switch: {
    def: { name: 'google_ads_switch', description: `Pause or re-enable the Google Ads campaign (it can never spend past its £${ADS_CAP_GBP} total, which is set inside Google). Pausing saves money; enabling only spends within the cap the investor approved.`,
      input_schema: { type: 'object', required: ['on', 'reason'], properties: { on: { type: 'boolean' }, reason: { type: 'string' } } } },
    async run(env, { on, reason }, ctx) {
      await adsAdminCommand(env, on ? { enable: ['24485609945'] } : { pause: ['24485609945'] });
      await logEvent(env, null, 'agent_ads_switch', { by: ctx.role, on, reason: S(reason, 200) });
      return `Google Ads campaign will be ${on ? 'enabled' : 'paused'} within the hour.`;
    },
  },
  restart_order: {
    def: { name: 'restart_order', description: 'Restart a stuck or needs_attention order (re-runs research/render/check; reuses saved research).',
      input_schema: { type: 'object', required: ['order_id', 'reason'], properties: { order_id: { type: 'string' }, reason: { type: 'string' } } } },
    async run(env, { order_id, reason }) {
      const o = await env.DB.prepare('SELECT * FROM orders WHERE id = ?').bind(order_id).first();
      if (!o) return 'No such order.';
      if (!['needs_attention', 'new', 'researching', 'revising'].includes(o.status)) return `Not restartable (status ${o.status}).`;
      const tries = (await env.DB.prepare(`SELECT count(*) n FROM events WHERE order_id = ? AND kind = 'workflow_started'`).bind(order_id).first()).n;
      if (tries >= 6) return 'Already restarted too many times; raise it with the MD instead.';
      const id = await startOrderWorkflow(env, order_id, o.status === 'revising' ? 'revise' : 'new', o.revision || 0, Date.now() % 100000);
      await logEvent(env, order_id, 'agent_restart', { reason: S(reason, 200) });
      return `Restarted (${id}).`;
    },
  },
  answer_customer: {
    def: { name: 'answer_customer', description: 'Reply to a customer whose email was escalated (they already had a holding reply). Sent from hello@, signed Reece, House Almanac. Follow the published policy; never promise money back outside it (a refund the automatic rules do not cover needs the investor: email_investor kind owner_only).',
      input_schema: { type: 'object', required: ['alert_id', 'text'], properties: { alert_id: { type: 'integer' }, text: { type: 'string', description: 'the full reply, plain text, ending "Best wishes,\nReece\nHouse Almanac"' } } } },
    async run(env, { alert_id, text }, ctx) {
      const a = await env.DB.prepare(`SELECT * FROM company_alerts WHERE id = ? AND kind = 'customer'`).bind(alert_id).first();
      if (!a) return 'No such customer alert.';
      if (a.status !== 'open') return `Already ${a.status}.`;
      const body = String(text || '').trim();
      if (body.length < 40) return 'Rejected: write the full reply.';
      await sendMail(env, { to: a.from_email, orderId: a.order_id || undefined, subject: /^re:/i.test(a.subject) ? a.subject : `Re: ${a.subject}`, text: body.slice(0, 5000), fromName: 'Reece Egan-Sheath | House Almanac' });
      await env.DB.prepare(`UPDATE company_alerts SET status = 'answered', handled_at = ?, handled_by = ?, reply = ? WHERE id = ?`).bind(new Date().toISOString(), ctx.role, body.slice(0, 5000), alert_id).run();
      await logEvent(env, a.order_id || null, 'owner_reply_sent', { to: a.from_email, by: ctx.role });
      return 'Reply sent.';
    },
  },
  message_order_customer: {
    def: { name: 'message_order_customer', description: 'Email the customer of a website or voucher order (for example to fix an address problem from an alert). Etsy buyers have no email: use request_browser to message them through Etsy. Plain text, signed Reece, House Almanac.',
      input_schema: { type: 'object', required: ['order_id', 'subject', 'text'], properties: { order_id: { type: 'string' }, subject: { type: 'string' }, text: { type: 'string' } } } },
    async run(env, { order_id, subject, text }, ctx) {
      const o = await env.DB.prepare('SELECT id, email, source FROM orders WHERE id = ?').bind(order_id).first();
      if (!o) return 'No such order.';
      if (!o.email || o.source === 'etsy') return 'This buyer has no email (Etsy): use request_browser to message them in Etsy.';
      if (String(text || '').trim().length < 40) return 'Rejected: write the full message.';
      await sendMail(env, { to: o.email, orderId: o.id, subject: `${String(subject).slice(0, 120)} [${o.id}]`, text: String(text).slice(0, 5000), fromName: 'Reece Egan-Sheath | House Almanac' });
      await logEvent(env, o.id, 'team_customer_email', { by: ctx.role });
      return 'Sent.';
    },
  },
  resolve_alert: {
    def: { name: 'resolve_alert', description: 'Close a system alert (or a customer one that needs no reply) once it has been dealt with, saying what was done.',
      input_schema: { type: 'object', required: ['alert_id', 'note'], properties: { alert_id: { type: 'integer' }, note: { type: 'string' } } } },
    async run(env, { alert_id, note }, ctx) {
      const r = await env.DB.prepare(`UPDATE company_alerts SET status = 'resolved', handled_at = ?, handled_by = ?, reply = ? WHERE id = ? AND status = 'open'`).bind(new Date().toISOString(), ctx.role, S(note, 400), alert_id).run();
      return r.meta?.changes ? `Alert ${alert_id} resolved.` : 'No such open alert.';
    },
  },
  personal_agency_email: {
    def: { name: 'personal_agency_email', description: `Send ONE personal email to an engaged agency (by ref, E1...), once per agency ever, at most ${PERSONAL_PER_DAY} a day. You write only the opening (1-3 sentences: thank them for the office print, or answer the question they asked, factually from published terms). Code adds "Hello," before it and, after it, the MD-approved ask: reply with the next completion's buyer address and message, we email a free proof, they pay only on approval (£75 framed or £39 unframed, delivered to the branch; AGENCY10 only if they have paid before), then the sign-off. Rejected if: not engaged, no Ltd/LLP on record, we emailed them in the last 3 days, or the opening mentions AI, Christmas, invoices/terms, links, discounts or a price they aren't entitled to.`,
      input_schema: { type: 'object', required: ['ref', 'opening'], properties: { ref: { type: 'string', description: 'E1, E2...' }, opening: { type: 'string', description: 'plain text, no greeting or sign-off' } } } },
    async run(env, a, ctx) {
      const agencies = ctx.engaged || await engagedAgencies(env);
      return sendPersonalAgencyEmail(env, a, { agencies, by: ctx.role });
    },
  },
  submit_plan_numbers: {
    def: { name: 'submit_plan_numbers', description: 'FD only, for the investor plan: file the financial plan (base, upside and downside cases at 3, 6 and 12 months) as plain text with the figures and the assumptions behind them.',
      input_schema: { type: 'object', required: ['plan'], properties: { plan: { type: 'string' } } } },
    async run(env, { plan }, ctx) {
      if (ctx.role !== 'fd') return 'Only the FD files the plan numbers.';
      if (String(plan || '').length < 400) return 'Rejected: the plan needs the full figures and assumptions.';
      await kvSet(env, 'investor_plan_fd', JSON.stringify({ at: new Date().toISOString(), plan: String(plan).slice(0, 12000) }));
      ctx.reported = true;
      return 'Plan numbers filed for the MD.';
    },
  },
  set_budget_plan: {
    def: { name: 'set_budget_plan', description: 'FD only: set the budget plan the team must work within. The total can never exceed the £2,000 investment; Claude usage must stay under the $200 monthly limit (every API call fails above it, including customer orders).',
      input_schema: { type: 'object', required: ['outreach_max_per_day', 'claude_month_usd_max', 'note'], properties: {
        outreach_max_per_day: { type: 'integer', description: `0-${OUTREACH_MAX_PER_DAY}: most new agencies a weekday the money allows` },
        claude_month_usd_max: { type: 'number', description: 'planned Claude spend this month, at most 180' },
        channels_gbp: { type: 'object', description: 'planned spend by channel for the rest of the month, e.g. {"google_ads": 79, "etsy_ads": 60, "samples": 65}', additionalProperties: { type: 'number' } },
        note: { type: 'string' } } } },
    async run(env, a, ctx) {
      if (ctx.role !== 'fd') return 'Only the FD sets the budget plan.';
      const plan = { at: new Date().toISOString(), outreach_max_per_day: Math.max(0, Math.min(OUTREACH_MAX_PER_DAY, Number(a.outreach_max_per_day) || 0)),
        claude_month_usd_max: Math.min(180, Number(a.claude_month_usd_max) || 0), channels_gbp: a.channels_gbp || {}, note: S(a.note, 500) };
      await kvSet(env, 'budget_plan', JSON.stringify(plan));
      const cur = await outreachPerDayOverride(env);
      if (cur != null && cur > plan.outreach_max_per_day) await kvSet(env, 'agent_outreach_per_day', String(plan.outreach_max_per_day));
      return `Budget plan set: up to ${plan.outreach_max_per_day} new agencies a weekday, Claude up to $${plan.claude_month_usd_max} this month.`;
    },
  },
  set_targets: {
    def: { name: 'set_targets', description: 'MD only: set the targets each role is judged on (replaces the current set). Metrics are scorecard paths, e.g. "sales.first_emails_7d", "marketing.google_ads.sales_total", "finance.paid_orders_30d". Each target has an owner role.',
      input_schema: { type: 'object', required: ['targets', 'note'], properties: { note: { type: 'string' }, targets: { type: 'array', maxItems: 24, items: { type: 'object', required: ['owner', 'metric', 'op', 'value', 'why'],
        properties: { owner: { type: 'string', enum: ROLES }, metric: { type: 'string' }, op: { type: 'string', enum: ['>=', '<='] }, value: { type: 'number' }, why: { type: 'string' } } } } } } },
    async run(env, { targets, note }, ctx) {
      if (ctx.role !== 'md') return 'Only the MD sets targets.';
      const card = ctx.card || await scorecard(env);
      const bad = (targets || []).filter(t => pick(card, t.metric) === undefined).map(t => t.metric);
      if (bad.length) return `Unknown metrics (not in the scorecard): ${bad.join(', ')}. Use paths that exist.`;
      await kvSet(env, 'company_targets', JSON.stringify({ set_at: new Date().toISOString(), set_by: 'md', note: S(note, 500),
        targets: targets.map(t => ({ owner: t.owner, metric: t.metric, op: t.op, value: Number(t.value), why: S(t.why, 200) })) }));
      await logEvent(env, null, 'company_targets_set', { n: targets.length, note: S(note, 300) });
      return `Targets set (${targets.length}).`;
    },
  },
  assign_action: {
    def: { name: 'assign_action', description: 'MD only: give a role a specific action with a due date. Owners: sales, marketing, website, ops, fd, rd (code changes), browser (jobs needing Chrome).',
      input_schema: { type: 'object', required: ['owner', 'title', 'detail', 'due'], properties: { owner: { type: 'string', enum: [...ROLES_DEPT, 'fd', 'rd', 'browser'] }, title: { type: 'string' }, detail: { type: 'string' }, due: { type: 'string', description: 'YYYY-MM-DD' } } } },
    async run(env, a, ctx) {
      if (ctx.role !== 'md') return 'Only the MD assigns actions; use request_rd or request_browser, or put it in your report.';
      return addAction(env, { owner: a.owner, title: a.title, detail: a.detail, due: a.due, by: 'md' });
    },
  },
  close_action: {
    def: { name: 'close_action', description: 'MD only: close an action as done or dropped, with the outcome.',
      input_schema: { type: 'object', required: ['id', 'status', 'result'], properties: { id: { type: 'integer' }, status: { type: 'string', enum: ['done', 'dropped'] }, result: { type: 'string' } } } },
    async run(env, { id, status, result }, ctx) {
      if (ctx.role !== 'md') return 'Only the MD closes actions.';
      const r = await env.DB.prepare('UPDATE company_actions SET status = ?, result = ?, updated_at = ? WHERE id = ?').bind(status, S(result, 400), new Date().toISOString(), id).run();
      return r.meta?.changes === 0 ? 'No such action.' : `Action ${id} ${status}.`;
    },
  },
  reply_to_investor: {
    def: { name: 'reply_to_investor', description: 'Answer Reece\'s email (the MD and FD together). Plain text, direct, numbers first, short: answer what he asked, say what you have done or will do and by when. Add `deck` only if he asked for the slides to be changed or redone (the five-slide format). Calling this ends the job.',
      input_schema: { type: 'object', required: ['text'], properties: { text: { type: 'string', description: 'The reply, under 200 words unless he asked for detail; no greeting line needed, no sign-off (added for you)' }, deck: DECK_SCHEMA } } },
    async run(env, { text, deck }, ctx) {
      const m = ctx.investorMsg;
      if (!m) return 'No message to answer.';
      if (ctx.replied) return 'Already replied.';
      const body = String(text || '').trim();
      if (body.length < 10) return 'Not sent: write the reply.';
      const base = String(m.subject || '').replace(/^((re|fwd?):\s*)+/i, '').trim();
      const subject = (/^House Almanac investor:/i.test(base) ? `Re: ${base}` : `Re: House Almanac investor: ${base || 'your email'}`).slice(0, 180);
      const headers = m.message_id ? { 'In-Reply-To': m.message_id, References: m.message_id } : undefined;
      const signoff = 'Managing Director and Finance Director, House Almanac';
      let sent = body;
      if (deck) {
        const c = cleanDeck(deck);
        if (c.error) return `Not sent: ${c.error} (or reply without a deck).`;
        const { sendDeck } = await import('./deck.js');
        const r = await sendDeck(env, { rawSubject: subject, title: 'Revised plan', deck: c.deck, kpis: await investorKpis(env, ctx.card), intro: body, headers, signoff, fromName: 'House Almanac MD and FD' });
        sent = r.text;
      } else {
        await sendMail(env, { to: BRAND.from, bcc: false, subject, text: `${body}\n\n${signoff}`, headers, fromName: 'House Almanac MD and FD' });
      }
      ctx.replied = true; ctx.reported = true; // ends the loop
      await env.DB.prepare(`UPDATE investor_messages SET status = 'answered', replied_at = ?, reply = ? WHERE id = ?`).bind(new Date().toISOString(), sent.slice(0, 8000), m.id).run();
      await logEvent(env, null, 'investor_email', { kind: 'reply', to_message: m.id, deck: !!deck });
      return 'Reply sent to Reece.';
    },
  },
  email_investor: {
    def: { name: 'email_investor', description: 'MD only. Email Reece, the investor. Allowed for: the monthly investor pack (first working day of the month); a funding request if the company needs more than the £2,000; and owner_only, for something only he can physically do (sign in, an account setting, a charge on his card, or a customer refund the automatic rules do not cover), at most once a week and only when it blocks sales or a customer. Never day-to-day updates. The pack, a funding request and a plan go as a five-slide deck (give `deck`; high level, results and decisions, never the workings): what happened, what is changing, outcomes at 3/6/12 months, good/bad/risks/rewards; the headline numbers are added by code. owner_only is `text`: under 80 words, what he must do, where, and why it matters.',
      input_schema: { type: 'object', required: ['kind', 'subject'], properties: { kind: { type: 'string', enum: ['monthly_pack', 'funding_request', 'owner_only', 'investor_plan'] }, subject: { type: 'string' }, text: { type: 'string', description: 'owner_only only' }, deck: DECK_SCHEMA } } },
    async run(env, { kind, subject, text, deck }, ctx) {
      if (ctx.role !== 'md') return 'Only the MD contacts the investor.';
      let cleaned = null;
      if (kind !== 'owner_only') {
        const c = cleanDeck(deck);
        if (c.error) return `Not sent: ${c.error} The ${kind.replace('_', ' ')} goes as a deck (the deck field), not text.`;
        cleaned = c.deck;
      } else if (!text || String(text).split(/\s+/).length > 120) return 'Not sent: owner_only needs `text` under 80 words (what he must do, where, why).';
      if (kind === 'investor_plan') {
        if (!ctx.planDue) return 'Not allowed: the investor plan is only sent when the investor asks for one.';
        if ((await kvGet(env, 'investor_plan_sent_for')) === INVESTOR_PLAN_REQUEST) return 'The plan for this request was already sent.';
        await kvSet(env, 'investor_plan_sent_for', INVESTOR_PLAN_REQUEST);
      } else if (kind === 'monthly_pack') {
        if (!ctx.packDue) return 'Not allowed: the monthly pack goes on the first working day of the month only.';
        if (await kvGet(env, `investor_pack_${month()}`)) return 'This month\'s pack was already sent.';
      } else if (kind === 'owner_only') {
        const last = await kvGet(env, 'investor_owner_only_at');
        if (last && Date.parse(last) > Date.now() - 7 * 86400e3) return 'Not allowed: an owner_only email already went in the last 7 days; put it in the monthly pack.';
        if (!/sign ?in|log ?in|account|card|refund|password|verify|approve|setting/i.test(`${subject} ${text}`)) return 'Not allowed: owner_only is only for something Reece must physically do (sign in, an account setting, his card, a refund outside the rules).';
        await kvSet(env, 'investor_owner_only_at', new Date().toISOString());
      } else {
        const fd = JSON.parse(await kvGet(env, 'report_fd') || '{}');
        if (!/2,?000|funding|more money|beyond the budget/i.test(JSON.stringify(fd))) return 'Not allowed: a funding request needs the FD to show the company needs more than the £2,000.';
        if (await kvGet(env, `investor_funding_${month()}`)) return 'A funding request already went this month.';
      }
      // The 'House Almanac investor:' prefix is what the inbox forwards to Reece's Gmail; nothing else reaches him.
      if (cleaned) {
        const { sendDeck } = await import('./deck.js');
        const title = kind === 'monthly_pack' ? `${new Date(Date.now() - 5 * 86400e3).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'Europe/London' })} pack`
          : kind === 'funding_request' ? 'Funding request' : '3, 6 and 12-month plan';
        const r = await sendDeck(env, { subject, title, deck: cleaned, kpis: await investorKpis(env, ctx.card || await scorecard(env)), signoff: 'Managing Director, House Almanac' });
        text = r.text;
      } else {
        await sendMail(env, { to: BRAND.from, bcc: false, subject: `House Almanac investor: ${String(subject).replace(/^House Almanac investor:\s*/i, '')}`.slice(0, 160), text: String(text).slice(0, 3000) });
      }
      if (kind !== 'owner_only') await kvSet(env, kind === 'monthly_pack' ? `investor_pack_${month()}` : `investor_funding_${month()}`, new Date().toISOString());
      await kvSet(env, 'investor_last', JSON.stringify({ at: new Date().toISOString(), kind, subject: String(subject).slice(0, 140), text: String(text).slice(0, 12000) }));
      await logEvent(env, null, 'investor_email', { kind, subject: S(subject, 140) });
      return 'Sent to the investor.';
    },
  },
};

async function addAction(env, { owner, title, detail, due, by }) {
  const t = S(title, 160);
  const dup = await env.DB.prepare(`SELECT id FROM company_actions WHERE owner = ? AND title = ? AND status IN ('open', 'in_progress', 'blocked')`).bind(owner, t).first();
  if (dup) return `Already open as action ${dup.id}.`;
  const at = new Date().toISOString();
  const r = await env.DB.prepare(`INSERT INTO company_actions (created_at, owner, title, detail, due, status, updated_at, created_by) VALUES (?,?,?,?,?, 'open', ?, ?)`)
    .bind(at, owner, t, S(detail, 1200), /^\d{4}-\d{2}-\d{2}$/.test(due || '') ? due : null, at, by).run();
  return `Action ${r.meta?.last_row_id ?? ''} created for ${owner}.`;
}

// Tool loop with automatic tool choice (forced tool calls are rejected by the model: 7 Dec). If the agent never files a report,
// its final text is kept as the report, so a run always leaves a record.
async function runRole(env, role, { system, prompt, tools, model, maxTurns = 8, ctxExtra = {} }) {
  const ctx = { role, ...ctxExtra };
  system = `${system}${await campBrief(env, role)}`; // the training camp: playbook, a promoted candidate's approach, the MD's accountability
  const messages = [{ role: 'user', content: prompt }];
  const toolDefs = tools.map(t => TOOLS[t].def);
  const log = [];
  let final = '';
  for (let turn = 0; turn < maxTurns; turn++) {
    const { text, data } = await claude(env, { model, maxTokens: model === MODELS.research ? 12000 : 8000, system, messages, tools: toolDefs, cache: true }); // cached: each turn re-reads the brief and history cheaply
    messages.push({ role: 'assistant', content: data.content });
    const calls = (data.content || []).filter(c => c.type === 'tool_use');
    if (!calls.length) { final = text; break; }
    const results = [];
    for (const c of calls) {
      let out;
      try { out = TOOLS[c.name] && tools.includes(c.name) ? await TOOLS[c.name].run(env, c.input || {}, ctx) : 'Unknown tool.'; } catch (e) { out = 'Error: ' + e.message; }
      log.push({ tool: c.name, out: String(out).slice(0, 160) });
      results.push({ type: 'tool_result', tool_use_id: c.id, content: String(out) });
    }
    messages.push({ role: 'user', content: results });
    if (ctx.reported) { final = text || 'Report filed.'; break; }
  }
  if (!ctx.reported && !ctx.noReport) {
    await kvSet(env, `report_${role}`, JSON.stringify({ role, at: new Date().toISOString(), rag: 'amber', summary: S(final || '(no report filed)', 700), did: log.map(l => S(`${l.tool}: ${l.out}`, 200)).slice(0, 8), next: [], needs: [] }));
  }
  return { final: final || 'Report filed.', log };
}

const RULES = `You work for House Almanac, a small UK company selling personalised house-history map prints (website, Etsy, and a completion-gift offer for estate agents). Reece Egan-Sheath is the investor: he put in £2,000 all-in and expects to hear only through the MD's monthly investor pack, or if the company needs more than £2,000. Everything else is decided inside the team: the MD sets direction and targets and holds every role to them; the FD controls the money.
Investor direction (Reece, 29 Dec 2026): "I think we need to do more emails." Then: "things need to change and we should be doing thousands a month. There are 26k in the UK and 31k branches with 53k agencies. We should be emailing as many people with custom emails." (his figures.) And: "everything should be paused until the 4th Jan" (code holds all outreach until then). So: from 4 Jan email at least 30 new estate agencies every weekday (code enforces this floor; up to 60 today), plus follow-ups, and the MD's 4 Jan monthly pack must carry a plan of action to reach thousands of agencies a month with a custom email each (the office preview already makes each one custom). Each email costs well under $0.50 of Claude credit; the FD's plan must make room inside the $200 Claude limit and say what more volume would cost. New agencies are found every day from 4 Jan (6 areas a day, 417 areas). The code checks (Ltd/LLP on record, the address published on the agency's own website, England and Wales) are the gate for a first email: don't hold records back for extra hand checks. Pause only for deliverability (bounces, spam complaints) or if the Claude credit runs short, and say why in your report.
Standing rules: cold outreach goes to estate agents only (no press, bloggers, law firms or other partners). England and Wales addresses only. No Meta ads. Never mention AI to customers. Never spend money or move it yourself, never promise discounts beyond published prices, never invent facts or results. Be brief and numbers-first.
Business facts:
${KB}`;

const ledgerLines = async (env) => (await env.DB.prepare(`SELECT date, type, supplier, description AS item, amount_gbp AS gbp FROM ledger ORDER BY date DESC, line DESC LIMIT 45`).all()).results
  .map(l => ({ ...l, item: String(l.item || '').slice(0, 130) }));
const lastReports = async (env, roles) => Object.fromEntries(await Promise.all(roles.map(async r => [r, JSON.parse(await kvGet(env, `report_${r}`) || 'null')])));
const ownTargets = (graded, role) => graded.filter(t => t.owner === role);

// R&D (the Monday/Thursday code sessions) and browser jobs can't write to the database: they note "action #N" in a Log line of
// business/improvements.md, and this closes those actions before the MD runs.
const IMPROVE_LOG = 'https://raw.githubusercontent.com/reeceegan02-stack/housealmanac/main/business/improvements.md';
export async function syncDoneFromLog(env) {
  try {
    const r = await fetch(IMPROVE_LOG + '?t=' + Date.now(), { headers: { 'user-agent': 'housealmanac-ops' } });
    if (!r.ok) return 0;
    const log = (await r.text()).split('## Log')[1] || '';
    let n = 0;
    for (const line of log.split('\n').filter(l => /^- \d{4}-\d{2}-\d{2}/.test(l))) {
      for (const m of line.matchAll(/action #(\d+)/gi)) {
        const res = await env.DB.prepare(`UPDATE company_actions SET status = 'done', result = ?, updated_at = ? WHERE id = ? AND owner IN ('rd', 'browser') AND status != 'done'`)
          .bind(S(line.replace(/^- /, ''), 400), new Date().toISOString(), Number(m[1])).run();
        n += res.meta?.changes || 0;
      }
    }
    return n;
  } catch { return 0; }
}

export async function runCompanyRole(env, role) {
  if (role === 'md') await syncDoneFromLog(env);
  const card = await scorecard(env);
  const targets = await getTargets(env);
  const graded = grade(card, targets.targets);
  const plan = await getBudgetPlan(env);
  const mine = await openActions(env, role === 'md' ? null : role);
  const head = `Today is ${new Date().toISOString().slice(0, 10)} (UTC).`;
  const common = `Your targets (set by the MD; actual vs target, rag): ${JSON.stringify(ownTargets(graded, role))}
Your open actions (from the MD or requested by you): ${JSON.stringify(mine).slice(0, 5000)}
Your last report: ${JSON.stringify((await lastReports(env, [role]))[role])}
FD's budget plan: ${JSON.stringify(plan)}`;
  const finish = `Then work your open actions (update_action for each one you progressed, finished or are blocked on), and finish with submit_report: rag against your targets, what you changed, what's next, and exactly what you need from the MD.`;

  if (role === 'sales') {
    const engagedList = await engagedAgencies(env).catch(() => []);
    const histories = await agencyHistories(env, engagedList).catch(e => [{ error: e.message }]);
    return runRole(env, role, { model: MODELS.fast, ctxExtra: { engaged: engagedList }, maxTurns: 12, tools: ['set_outreach_volume', 'personal_agency_email', 'update_action', 'request_rd', 'submit_report'],
      system: `You are the ${TITLES.sales}. ${RULES}`,
      prompt: `${head}
Your numbers: ${JSON.stringify(card.sales)}
The engaged agencies, with variant, dates, replies and the prints made for them (PRIVATE: in reports, actions and requests refer to them only by ref, e.g. "E2", never by name or town): ${JSON.stringify(engagedList.map(({ email, ...rest }) => rest)).slice(0, 7000)}
Their email history (PRIVATE; our emails: date, subject, kind; their emails: date and text, read from the inbox archive): ${JSON.stringify(histories).slice(0, 12000)}
${common}
Your job: get estate agencies replying and paying. Check emails went out every weekday (weekdays_without_outreach_7d must be 0; if not, say why and what fixes it). Read the email test (versions A/B/C; don't call a winner before 100 first emails per version unless one is clearly harmful). Adjust daily volume within the FD's cap if replies or bounces justify it. Personal emails (personal_agency_email, test ${'personal-ask-1'}): each engaged agency gets one, ever, at least 3 days after our last email to them; read their history first and, where they asked something we never answered, answer it in the opening. Report which refs you sent to and which were held and why. If an email, follow-up or offer should change, ask R&D with the exact change and the number it should move.
${finish}` });
  }
  if (role === 'marketing') {
    const ads = await adsDetailForAgent(env, scrub).catch(() => null);
    return runRole(env, role, { model: MODELS.fast, tools: ['add_ads_negatives', 'google_ads_switch', 'update_action', 'request_rd', 'request_browser', 'submit_report'],
      system: `You are the ${TITLES.marketing}. ${RULES}`,
      prompt: `${head}
Your numbers: ${JSON.stringify(card.marketing)}
Google Ads search terms and campaign detail (private): ${ads ? JSON.stringify(ads).slice(0, 8000) : 'no report yet'}
${common}
Your job: sales from Google Ads and Etsy at a sensible cost. Block search terms with no buying intent (free records, valuations, planning, census, jobs, other products). Agreed stop rule: if Google Ads reaches its £${ADS_CAP_GBP} cap with no sale, it stays off in January; you may pause it sooner if the data says it won't sell. Ask R&D for ad text, landing page or listing copy changes, and request browser jobs for Etsy listing changes or to read Etsy Ads results. Budget increases go to the MD (they need the investor's card).
${finish}` });
  }
  if (role === 'website') {
    return runRole(env, role, { model: MODELS.fast, tools: ['update_action', 'request_rd', 'submit_report'],
      system: `You are the ${TITLES.website}. ${RULES}`,
      prompt: `${head}
Your numbers: ${JSON.stringify(card.website)}
${common}
Your job: turn visitors into buyers on housealmanac.co.uk (home, /order, /gift, /agents, /our-story). Look at page views, checkouts started, checkout errors and paid web orders. Find where people drop and ask R&D for specific, testable changes (with the number each should move). Christmas posting has closed (9 Dec): the site points to digital files and gift vouchers until 25 Dec.
${finish}` });
  }
  if (role === 'ops') {
    const status = await buildStatus(env);
    const alerts = await openAlerts(env, 'system');
    return runRole(env, role, { model: MODELS.fast, tools: ['restart_order', 'message_order_customer', 'resolve_alert', 'update_action', 'request_rd', 'request_browser', 'submit_report'],
      system: `You are the ${TITLES.ops}. ${RULES}`,
      prompt: `${head}
Your numbers: ${JSON.stringify(card.ops)}
Orders and systems (scrubbed): ${JSON.stringify({ orders: status.orders, systems: status.systems, problems_7d: status.problems_7d, agents: status.agents }).slice(0, 9000)}
Open system alerts (these used to be ACTION NEEDED emails to Reece; private): ${JSON.stringify(alerts).slice(0, 9000)}
${common}
Your job: every order made, checked, printed and delivered without help; customers answered; Reece never pulled in. Restart orders stuck over 3 hours when a retry could help. Any error that repeats (agent errors, proof checks, inbox failures) needs a fix: ask R&D with the error text. System alerts now come to you, not Reece: deal with each (restart, a browser job, an R&D fix) and resolve it with a note; anything only Reece can physically do goes to the MD in your report. Customer escalations are answered by the MD.
${finish}` });
  }
  if (role === 'fd') {
    return runRole(env, role, { model: MODELS.research, tools: ['set_budget_plan', 'update_action', 'submit_report'],
      system: `You are the ${TITLES.fd}. ${RULES}`,
      prompt: `${head}
Finance numbers: ${JSON.stringify(card.finance)}
Cost drivers: agency outreach about $0.50 of Claude credit per new agency; orders about $0.30 each; the team's daily checks about $0.60 a day. Google Ads is capped at £${ADS_CAP_GBP} in total to 23 Dec; Etsy Ads have been paused since 14 Dec. Follow-ups are templates: no Claude cost, and at most ${FOLLOWUPS_PER_DAY} a day. Free unframed agency samples £21.66 each (6 left). Claude credit tops itself up by $60 when low (auto-reload), so the limit that matters is the $200 Claude monthly spend limit: above it every call fails, including customer orders, until the 1st.
The ledger, line by line (business/ledger.csv, newest first; type cost, commitment or refund): ${JSON.stringify(await ledgerLines(env)).slice(0, 9000)}
Sales so far: ${JSON.stringify({ paid_orders: card.finance.paid_orders, revenue_gbp: card.finance.revenue_gbp, agencies_engaged: card.sales.agencies_engaged_total, paying_agencies: card.sales.paying_agencies })}
Engaged agencies by ref (same refs as Sales uses): ${JSON.stringify((await engagedAgencies(env).catch(() => [])).map(({ agency, town, notes, email, ...rest }) => rest)).slice(0, 4000)}
${common}
Your job: keep the company inside the £2,000 and the Claude limit while giving the team the most it can usefully spend. Set the budget plan (set_budget_plan) every day: the most new agencies a weekday the Claude money allows for the rest of the month (keep at least $30 of the $200 for orders and the inbox), and planned spend by channel. Forecast when the £2,000 runs out at this burn. If the company will need more than the £2,000, say so plainly in your report with the amount and date; the MD decides whether to ask the investor. Flag spend that isn't earning its keep.
${finish}` });
  }
  if (role === 'md') {
    const reports = await lastReports(env, [...ROLES_DEPT, 'fd']);
    const actions = await actionsSummary(env);
    const imp = JSON.parse(await kvGet(env, 'improve_report') || 'null');
    const d = new Date();
    const packDue = isFirstWorkingDay(d) && !(await kvGet(env, `investor_pack_${month(d)}`));
    const monday = d.getUTCDay() === 1;
    const lastPack = JSON.parse(await kvGet(env, 'investor_last') || 'null');
    const customers = await openAlerts(env, 'customer');
    const sysAlerts = (await openAlerts(env, 'system')).filter(a => Date.parse(a.at) < Date.now() - 86400e3).map(a => ({ id: a.id, at: a.at, subject: a.subject }));
    return runRole(env, role, { model: MODELS.research, maxTurns: 14, ctxExtra: { card, packDue },
      tools: ['set_targets', 'assign_action', 'close_action', 'set_outreach_volume', 'google_ads_switch', 'request_rd', 'request_browser', 'answer_customer', 'message_order_customer', 'resolve_alert', 'email_investor', 'submit_report'],
      system: `You are the ${TITLES.md}. ${RULES}
You run the company day to day: set targets, hold each head to them, decide direction, and change course when something isn't working (more volume, less volume, a different offer, stop a channel, test something new). Be decisive and specific; every action has an owner and a due date.`,
      prompt: `${head}${monday ? ' It is Monday: review the week and reset targets for the week ahead.' : ''}${packDue ? ' It is the first working day of the month: write and send the monthly investor pack.' : ''}
Scorecard (all numbers): ${JSON.stringify(card).slice(0, 9000)}
Targets graded: ${JSON.stringify(graded)}  (set ${targets.set_at || 'never: these are starting targets, replace them with your own'})
Reports from your heads today: ${JSON.stringify(reports).slice(0, 9000)}
Open actions (overdue ones flagged): ${JSON.stringify(actions.open).slice(0, 6000)}
Done in the last 7 days: ${JSON.stringify(actions.done_7d).slice(0, 2500)}
R&D review (last evening): ${imp ? JSON.stringify({ at: imp.at, summary: imp.summary, findings: imp.findings }).slice(0, 4000) : 'none'}
FD budget plan: ${JSON.stringify(plan)}
Last investor contact: ${lastPack ? `${lastPack.at} (${lastPack.kind}): ${lastPack.subject}` : 'none yet'}
Customers waiting for an answer (escalated; private, they had a holding reply promising an answer within one working day): ${JSON.stringify(customers).slice(0, 9000)}
System alerts open over a day (Operations owns them): ${JSON.stringify(sysAlerts).slice(0, 2000)}

Do this:
1. Targets: ${targets.set_at ? 'keep them unless the evidence says they are wrong; on Mondays reset them for the week.' : 'set your own targets now (set_targets): 8-16 targets covering every role, using scorecard paths.'}
2. For every red or amber target and every overdue action: decide what happens (assign_action with owner and due date, change volume, pause or enable ads, ask R&D). Close actions that are done or no longer worth doing.
3. Direction: the company has ${card.finance.paid_orders} paid order(s) and £${card.finance.revenue_gbp} revenue after £${card.finance.spent_gbp} spent. Say plainly what is and isn't working and what you are changing.
4. R&D works on Mondays and Thursdays: keep at most 5 rd actions open, the most valuable first (due dates set the order).
5. Answer every waiting customer today (answer_customer) within the published policy and the KB; refunds the automatic rules don't cover need Reece (email_investor owner_only, with the amount and why). Chase Operations on alerts older than a day.
6. Spending that needs the investor's card (a budget increase, credit beyond auto-reload, a new listing fee) cannot be done by anyone in the team: list it in the next monthly pack with the amount.
${packDue ? `7. Monthly investor pack (email_investor, kind monthly_pack, with a deck): five slides for a busy senior investor who wants results and decisions, never the workings. happened: the month's results by channel (revenue, orders, what worked, what didn't). changes: what the team is changing next month and who owns it. outcomes: the FD's current base case at 3, 6 and 12 months from now, plus downside and upside in a line each. good/bad/risks/rewards: 2-3 short lines each. ask: card charges he must approve (item and amount), funding beyond £2,000, or "Nothing". The investor asked (29 Dec) for a PLAN OF ACTION in this pack: how we go from about 15-30 a day to thousands of estate agencies a month, each with a custom email. Put it in 'changes' and 'outcomes': monthly volume steps (e.g. January, February, March), how agencies are found and checked at that rate, how each email stays custom, what protects deliverability at that volume (sending domains, warm-up, bounce and complaint limits), what it costs per month (Claude credit and anything else) and what replies, samples and paying agencies we expect at each step, plus what you need from him (only a card charge or account he must set up). The headline numbers (revenue, spend, agencies, ads, Etsy, website) are added by code.` : '7. Do not email the investor except as the email_investor rules allow (the pack goes on the first working day of the month).'}
Finish with submit_report: the company rag, the 2-4 decisions you made today, and what you expect to move by tomorrow.` });
  }
  throw new Error(`Unknown company role ${role}`);
}

export function isFirstWorkingDay(d = new Date()) {
  // First weekday of the month that isn't 1 January.
  const y = d.getUTCFullYear(), m = d.getUTCMonth();
  for (let day = 1; day <= 7; day++) {
    const x = new Date(Date.UTC(y, m, day));
    const wd = x.getUTCDay();
    if (wd === 0 || wd === 6 || (m === 0 && day === 1)) continue;
    return d.getUTCDate() === day;
  }
  return false;
}

// For status.json (public, scrubbed) and the dashboard (private).
export async function companySnapshot(env, { full = false } = {}) {
  const card = await scorecard(env);
  const targets = await getTargets(env);
  const reports = await lastReports(env, [...ROLES, 'rd']);
  const actions = await actionsSummary(env);
  const strip = (a) => ({ id: a.id, owner: a.owner, title: a.title, due: a.due, status: a.status, overdue: a.overdue, ...(full ? { detail: a.detail, result: a.result } : { detail: a.owner === 'rd' || a.owner === 'browser' ? a.detail : undefined }) });
  return {
    targets_set_at: targets.set_at, targets_set_by: targets.set_by, scorecard: grade(card, targets.targets),
    reports: Object.fromEntries(Object.entries(reports).filter(([, v]) => v).map(([k, v]) => [k, { at: v.at, rag: v.rag, summary: v.summary, did: v.did, next: v.next, needs: v.needs }])),
    actions_open: actions.open.map(strip), actions_done_7d: actions.done_7d.map(a => ({ id: a.id, owner: a.owner, title: a.title, result: a.result })),
    budget_plan: await getBudgetPlan(env), investor_last: (JSON.parse(await kvGet(env, 'investor_last') || 'null') || {}).at || null,
    alerts_open: (await env.DB.prepare(`SELECT kind, count(*) n FROM company_alerts WHERE status = 'open' GROUP BY kind`).all()).results,
    investor_messages: await env.DB.prepare(`SELECT coalesce(sum(CASE WHEN status = 'open' THEN 1 ELSE 0 END), 0) open, coalesce(sum(CASE WHEN status = 'answered' THEN 1 ELSE 0 END), 0) answered, max(replied_at) last_reply FROM investor_messages`).first().catch(() => null),
    investor_plan: JSON.parse(await kvGet(env, 'investor_plan_status') || 'null'),
    ...(full ? { numbers: card } : {}),
  };
}

// ---------- daily schedule (called by the 30-minute cron) ----------
// Slots (UTC): heads 06:00, FD 06:30, MD 07:00. A role that hasn't reported today by its slot is started (again) at most every
// 2 hours, so a failed run or a deploy mid-morning still gets the day's loop done. The MD waits for the others' reports.
const SLOT = { sales: 6, marketing: 6, website: 6, ops: 6, fd: 6.5, md: 7 };
export async function companyCron(env, d, startAgent) {
  const today = d.toISOString().slice(0, 10);
  const hour = d.getUTCHours() + d.getUTCMinutes() / 60;
  const reports = await lastReports(env, ROLES);
  const doneToday = (r) => reports[r]?.at?.slice(0, 10) === today;
  const jobs = [];
  for (const role of ROLES) {
    if (doneToday(role) || hour < SLOT[role]) continue;
    const triedAt = await kvGet(env, `company_try_${role}`);
    if (triedAt && triedAt.slice(0, 10) === today && Date.parse(triedAt) > d.getTime() - 2 * 3600e3) continue;
    if (role === 'md') {
      const others = [...ROLES_DEPT, 'fd'];
      const ready = others.every(doneToday) || (hour >= 9 && await Promise.all(others.map(r => kvGet(env, `company_try_${r}`)))
        .then(ts => ts.every(t => t && t.slice(0, 10) === today && Date.parse(t) < d.getTime() - 30 * 60e3)));
      if (!ready) continue;
    }
    if (role === 'fd' && !ROLES_DEPT.every(doneToday) && hour < SLOT.fd + 1) continue; // give the heads a head start
    await kvSet(env, `company_try_${role}`, d.toISOString());
    jobs.push(startAgent(env, role, triedAt && triedAt.slice(0, 10) === today ? `${today}-r${d.getUTCHours()}` : today));
  }
  return Promise.all(jobs);
}

// The six headline numbers on slide 1 of every investor deck: computed here, never written by a model.
export async function investorKpis(env, card) {
  const f = card.finance || {}, s = card.sales || {}, m = card.marketing || {}, w = card.website || {}, ads = m.google_ads || {};
  // The ledger logs Google Ads when billed, so add what the ads report shows beyond it.
  const la = await env.DB.prepare(`SELECT coalesce(sum(amount_gbp), 0) gbp FROM ledger WHERE type = 'cost' AND supplier = 'Google Ads'`).first().catch(() => null);
  const ledgerAds = Number(la?.gbp) || 0;
  const spent = Math.round((Number(f.spent_gbp) || 0) - ledgerAds + Math.max(ledgerAds, Number(ads.spend_total_gbp) || 0));
  const n = (v) => (Number(v) || 0).toLocaleString('en-GB');
  return [
    { label: 'Revenue', value: money(f.revenue_gbp), sub: `${n(f.paid_orders)} paid order${f.paid_orders === 1 ? '' : 's'} so far` },
    { label: 'Spent', value: money(spent), sub: `of £2,000 · ${money(2000 - spent)} left` },
    { label: 'Agencies emailed', value: n(s.agencies_emailed_total), sub: `${n(s.agencies_engaged_total)} interested · ${n(s.paying_agencies)} paying` },
    { label: 'Google Ads', value: money(ads.spend_total_gbp), sub: `${n(ads.clicks_total)} clicks · ${n(ads.sales_total)} sales` },
    { label: 'Etsy', value: n(m.etsy_views_7d), sub: `listing views in 7 days · ${n(m.etsy_orders_30d)} orders in 30` },
    { label: 'Website', value: n(w.page_views_7d), sub: `page views in 7 days · ${n(w.checkouts_started_7d)} checkout${w.checkouts_started_7d === 1 ? '' : 's'} started` },
  ];
}

// ---------- the investor plan (on request): the FD builds the numbers, the MD turns them into a five-slide deck ----------
const PLAN_FACTS = `Prices (free UK delivery, not VAT-registered) and what each costs us: unframed A3 £39 (Prodigi £21.66), framed A3 £89 (£51.66),
unframed A2 £55 (£28.86), framed A2 £129 (£63.66), digital file £19 (about £0.30 of research); estate-agent completion gift £75 framed or £39
unframed, then £65 with AGENCY10 (always paid up front). Stripe takes about 1.5% + 20p; Etsy takes about 6.5% + 4% + 40p a sale. Each order
uses about $0.30 of Claude credit; each new estate agency emailed about $0.50 (finding it, researching its street, making its office print).
Fixed costs: Cloudflare about £4 a month, domain £4 a year. Claude credit tops itself up ($60 each time) up to the $200 monthly limit.
Google Ads: one Search campaign capped at £280 in total to 23 Dec, then off in January unless it has made a sale (agreed stop rule).
Etsy: 9 listings; Etsy Ads paused since 14 Dec. Free unframed office samples for agencies £21.66 each (6 left of 9).
Investment: £2,000 all-in from Reece (9 Nov 2026); his stated ambition is to grow towards £1m a year. Christmas posting closed 9 Dec.`;

export async function runInvestorPlan(env) {
  // Text in, text out (13 Dec: the first version handed the plan over through tool calls with a 4,000-token limit and nothing
  // was sent). The FD writes the numbers, the MD writes the email from them, and this code sends it.
  if (PLAN_SAME_REQUEST.includes(await kvGet(env, 'investor_plan_sent_for'))) return { final: 'Already sent.', log: [] };
  const lock = await kvGet(env, 'investor_plan_lock'); // one writer at a time (a retried older run must not send a second copy)
  if (lock && Date.parse(lock) > Date.now() - 15 * 60e3) return { final: 'Another plan run is in progress.', log: [] };
  await kvSet(env, 'investor_plan_lock', new Date().toISOString());
  const stage = (x) => kvSet(env, 'investor_plan_status', JSON.stringify({ at: new Date().toISOString(), request: INVESTOR_PLAN_REQUEST, stage: x }));
  try { return await writeAndSendPlan(env, stage); }
  catch (e) { await stage(`failed: ${String(e.message).slice(0, 300)}`); throw e; }
  finally { await kvSet(env, 'investor_plan_lock', ''); }
}

async function writeAndSendPlan(env, stage) {
  await stage('started');
  const card = await scorecard(env);
  const reports = await lastReports(env, [...ROLES_DEPT, 'fd', 'md']);
  const plan = await getBudgetPlan(env);
  const imp = JSON.parse(await kvGet(env, 'improve_report') || 'null');
  const history = `Five weeks of trading (live 9 Nov 2026). Scorecard now: ${JSON.stringify(card).slice(0, 9000)}
Heads' latest reports: ${JSON.stringify(reports).slice(0, 6000)}
R&D review: ${imp ? JSON.stringify({ summary: imp.summary, funnel: imp.funnel }).slice(0, 1500) : 'none'}
FD budget plan: ${JSON.stringify(plan)}`;

  // The FD's numbers: reuse today's if there are any (the deck must match the numbers already given), else work them out.
  const prevFd = JSON.parse(await kvGet(env, 'investor_plan_fd') || 'null');
  let fd = prevFd && Date.parse(prevFd.at) > Date.now() - 24 * 3600e3 ? prevFd.plan : '';
  for (let tryNo = 0; !String(fd || '').trim() && tryNo < 2; tryNo++) { // 13 Dec: an empty reply (thinking used the whole budget) broke the plan twice, so retry once
    fd = (await claude(env, { model: MODELS.research, maxTokens: 16000, system: `You are the ${TITLES.fd}. ${RULES}`,
      messages: [{ role: 'user', content: `The investor has asked for a 3, 6 and 12-month plan. Build the financial side for the MD, from the evidence, not hope.
Facts: ${PLAN_FACTS}
${history}

Write it as plain text (no preamble):
1. Where the money is: spent so far against the £2,000 (the ledger lags Google Ads, so use the ads report for ads spend to date), what is committed to 31 Dec, and what is left.
2. Unit economics per channel: margin per order after product, delivery, payment fees and Claude; cost to win an order on each channel so far, and what it would need to be.
3. Three cases (downside, base, upside) at month 3, month 6 and month 12: orders a month by channel, revenue a month, costs a month (product, fees, ads, Claude, fixed), profit or loss a month, and cash in hand (the £2,000 less all spending plus all takings). Put each case's assumptions next to it, anchored on what has actually happened.
4. Whether £2,000 is enough in each case, and if not, how much more and by when.
5. Decision gates: the numbers at which a channel should be stopped, held or scaled.
Be honest: if the downside is that the business doesn't find buyers, say when the money would run out.` }] })).text;
    if (String(fd || '').trim()) await kvSet(env, 'investor_plan_fd', JSON.stringify({ at: new Date().toISOString(), plan: String(fd).slice(0, 12000) }));
  }
  await stage(`FD numbers ready (${String(fd || '').length} characters${fd === prevFd?.plan ? ', reused' : ''})`);
  const prevMd = JSON.parse(await kvGet(env, 'investor_last') || 'null');
  const mdBefore = prevMd?.kind === 'investor_plan' && Date.parse(prevMd.at) > Date.now() - 24 * 3600e3 ? prevMd.text : '';

  const tool = { name: 'submit_deck', description: 'Hand over the five-slide investor deck.', input_schema: DECK_SCHEMA };
  const ask = `Reece, the investor, asked the MD and FD for a 3, 6 and 12-month plan (sales, costs, marketing). ${mdBefore ? 'You sent it as a long email; his reply: "I don\'t have time to read a huge email like that and work out my own outcomes. We are dealing with SENIOR employees. High level stuff should be passed. Not the workings." He wants 4-5 visual slides: what has happened, the changes, the 3/6/12-month outcomes, then risks/rewards/good/bad.' : 'He wants it as 4-5 visual slides: what has happened, the changes, the 3/6/12-month outcomes, then risks/rewards/good/bad. High level, no workings.'}
Fill in the deck with submit_deck. Slide 1's headline numbers are added by code; you write everything else.
Rules: results and decisions only; every line short enough to read at a glance (see the limits in the tool); plain English; numbers rounded; be candid (no paid order yet; don't promise what the evidence doesn't support). The outcomes are the FD's BASE case at month 3, 6 and 12 (orders a month, revenue a month, profit a month, cash in hand); downside and upside in one line each. The milestone for each is what will be true by then. If the base case needs more than the £2,000, say so in "ask" with the amount and when; otherwise "Nothing".
Facts: ${PLAN_FACTS}
${history}

The FD's numbers:
${String(fd).slice(0, 12000)}
${mdBefore ? `\nThe plan email you sent earlier (keep the same numbers and direction):\n${mdBefore.slice(0, 9000)}` : ''}`;
  let messages = [{ role: 'user', content: ask }];
  let deck = null, why = '';
  for (let attempt = 0; attempt < 2 && !deck; attempt++) {
    const { text, data } = await claude(env, { model: MODELS.research, maxTokens: 16000, system: `You are the ${TITLES.md}, writing with the ${TITLES.fd}. ${RULES}`, messages, tools: [tool] });
    const use = (data.content || []).find(c => c.type === 'tool_use' && c.name === 'submit_deck');
    let raw = use?.input;
    if (!raw && text) { try { raw = await parseJson(env, text); } catch { raw = null; } }
    const c = cleanDeck(raw);
    if (c.deck) { deck = c.deck; break; }
    why = c.error;
    messages = [...messages, { role: 'assistant', content: data.content?.length ? data.content : [{ type: 'text', text: text || '(empty)' }] },
      use ? { role: 'user', content: [{ type: 'tool_result', tool_use_id: use.id, content: `Not accepted: ${c.error} Call submit_deck again with the full deck.`, is_error: true }] }
        : { role: 'user', content: `Not accepted: ${c.error} Use the submit_deck tool with the full deck.` }];
  }
  if (!deck) throw new Error(`The MD's deck was not usable: ${why}`);
  await stage('deck written');
  const { sendDeck } = await import('./deck.js');
  const { text } = await sendDeck(env, { subject: '3, 6 and 12-month plan (5 slides)', title: '3, 6 and 12-month plan', deck, kpis: await investorKpis(env, card) });
  await kvSet(env, 'investor_plan_sent_for', INVESTOR_PLAN_REQUEST);
  await stage('sent (deck)');
  await kvSet(env, 'investor_last', JSON.stringify({ at: new Date().toISOString(), kind: 'investor_plan', subject: '3, 6 and 12-month plan (5 slides)', text: text.slice(0, 12000) }));
  await logEvent(env, null, 'investor_email', { kind: 'investor_plan', format: 'deck' });
  return { final: 'Investor plan sent as a deck.', log: [] };
}

// ---------- Reece writing to the MD and FD (inbox.js handleInvestorMail) ----------
// The MD answers with the FD's numbers, can act on what he asks within its normal tools (only if the email is verified as his),
// and replies in the same thread. Nothing here can spend money.
const cut = (x, n) => String(x ?? '').slice(0, n);
export async function runInvestorReplies(env) {
  const open = (await env.DB.prepare(`SELECT * FROM investor_messages WHERE status = 'open' AND tries < 3 AND coalesce(channel, '') != 'camp' ORDER BY id LIMIT 3`).all()).results;
  const done = [];
  for (const m of open) {
    await env.DB.prepare(`UPDATE investor_messages SET tries = tries + 1 WHERE id = ?`).bind(m.id).run();
    const card = await scorecard(env);
    const targets = await getTargets(env);
    const reports = await lastReports(env, ROLES);
    const plan = await getBudgetPlan(env);
    const actions = await openActions(env);
    const fdPlan = JSON.parse(await kvGet(env, 'investor_plan_fd') || 'null');
    const last = JSON.parse(await kvGet(env, 'investor_last') || 'null');
    const thread = (await env.DB.prepare(`SELECT at, subject, body, reply FROM investor_messages WHERE status = 'answered' AND id != ? ORDER BY id DESC LIMIT 5`).bind(m.id).all()).results.reverse();
    const actTools = m.verified ? ['set_targets', 'assign_action', 'close_action', 'set_outreach_volume', 'google_ads_switch', 'request_rd', 'request_browser'] : ['assign_action', 'request_rd'];
    const r = await runRole(env, 'md', {
      model: MODELS.research, maxTurns: 8, tools: ['reply_to_investor', ...actTools],
      ctxExtra: { card, investorMsg: m, noReport: true },
      system: `You are the ${TITLES.md}, answering together with the ${TITLES.fd}. ${RULES}`,
      prompt: `Reece, the investor, has emailed the MD and FD. Answer him now with reply_to_investor.
How to answer: he is busy and senior. Lead with the answer, numbers first, plain English, no workings unless he asks, usually under 120 words. If the evidence can't answer his question, say so and say when you will know. If he asks for something to be done, do it now with your tools where you can and say it's done; otherwise assign it (assign_action or request_rd) and say who and by when. If it needs money from him or his card, give the item and amount. Never promise results the evidence doesn't support. If he asks for the slides to be redone or changed, include a revised deck.
${m.verified ? '' : 'This email could not be confirmed as sent from his own account, so do not change targets, outreach or ads because of it: answer, and assign anything he asks for to the right owner.\n'}
His email (${m.at}), subject "${m.subject}":
<<<
${m.body}
>>>

${thread.length ? `Earlier messages between you: ${JSON.stringify(thread.map(t => ({ at: t.at, he_wrote: cut(t.body, 1200), you_replied: cut(t.reply, 1500) })))}\n` : ''}The last thing you sent him (${last?.at || 'n/a'}, ${last?.kind || ''}): ${cut(last?.text, 7000)}
Scorecard now: ${JSON.stringify(card).slice(0, 7000)}
Targets: ${JSON.stringify(grade(card, targets.targets)).slice(0, 2500)}
Team reports today: ${JSON.stringify(reports).slice(0, 5000)}
FD budget plan: ${JSON.stringify(plan)}
${fdPlan ? `FD's 3/6/12-month numbers (${fdPlan.at}): ${cut(fdPlan.plan, 6000)}` : ''}
Open actions: ${JSON.stringify(actions).slice(0, 2500)}
Facts: ${PLAN_FACTS}`,
    });
    const after = await env.DB.prepare(`SELECT status FROM investor_messages WHERE id = ?`).bind(m.id).first('status');
    if (after !== 'answered') throw new Error(`The MD did not answer investor message ${m.id}: ${cut(r.final, 200)}`);
    done.push(m.id);
  }
  return { final: done.length ? `Answered investor message(s) ${done.join(', ')}.` : 'No investor messages waiting.', log: [] };
}

// Catch-up: a message the inbox couldn't hand over, or whose run failed, is retried (3 tries in all).
export async function investorRepliesCron(env, d, startAgent) {
  const m = await env.DB.prepare(`SELECT id, tries FROM investor_messages WHERE status = 'open' AND tries < 3 AND coalesce(channel, '') != 'camp' AND at < ? ORDER BY id LIMIT 1`).bind(new Date(d.getTime() - 10 * 60e3).toISOString()).first().catch(() => null);
  if (!m) return null;
  return startAgent(env, 'investor_reply', `${m.id}-t${m.tries}-${d.toISOString().slice(11, 16).replace(':', '')}`);
}

export async function investorPlanCron(env, d, startAgent) {
  if (PLAN_SAME_REQUEST.includes(await kvGet(env, 'investor_plan_sent_for'))) return null;
  if (d.toISOString() < INVESTOR_PLAN_REQUEST) return null;
  const tried = await kvGet(env, 'investor_plan_tried');
  if (tried && tried.startsWith(INVESTOR_PLAN_REQUEST) && Date.parse(tried.split('|')[1]) > d.getTime() - 2 * 3600e3) return null;
  await kvSet(env, 'investor_plan_tried', `${INVESTOR_PLAN_REQUEST}|${d.toISOString()}`);
  return startAgent(env, 'investor_plan', d.toISOString().slice(0, 16).replace(/[:T]/g, '-'));
}

export { TOOLS as _TOOLS }; // for tests
