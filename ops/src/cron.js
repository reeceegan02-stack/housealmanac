import { AGENT_UNFRAMED } from './pricing.js';
import { PRINT_COST_GBP } from './products.js';
// Scheduled jobs: shipping updates, stuck orders, agent follow-ups, weekly summary.
import { ensureSchema, updateOrder, logEvent, now, BRAND } from './util.js';
import { getPrintOrder } from './prodigi.js';
import { sendMail, shippedEmail } from './mail.js';
import { startOrderWorkflow } from './orders.js';
import { pollEtsy, etsyMarkShipped, etsyApprovalWatch } from './etsy.js';
import { reconcileStripe } from './stripe-orders.js';
import { sendOutbox } from './outbox.js';
import { buildStatus, lastWorkflowError } from './status.js';
import { startAgent } from './agent.js';
import { companyCron, investorPlanCron, investorRepliesCron } from './company.js';
import { FIRST_SQL, FOLLOW_SQL, emailTestResults } from './variants.js';
import { systemsCheck } from './check.js';
import { PREPAID_USD, AUTO_RELOAD } from './claude.js';
import { kvGet, kvSet } from './util.js';
import { creditReserveHit } from './controls.js';
import { syncLedger, etsyListingStats } from './metrics.js';
import { startDailyOutreach, samplesStatus, zeroSendAlert } from './outreach.js';
import { voucherSafetyNet } from './voucher.js';
import { adsSummary } from './ads.js';
import { setLinkRedirects } from './stripe.js';

export async function runScheduled(event, env) {
  await ensureSchema(env);
  const d = new Date(event.scheduledTime || Date.now());
  const jobs = [checkShipping(env), retryStuck(env), pollEtsy(env), reconcileStripe(env), creditWatch(env), etsyApprovalWatch(env), sendOutbox(env), voucherSafetyNet(env), sampleFollowUp(env), syncLedger(env), etsyListingStats(env)]; // stripeRedirectsOnce: off until the Stripe key has Payment Links read+write
  if (d.getUTCHours() >= 10 && d.getUTCHours() <= 16 && d.getUTCMinutes() < 30) jobs.push(startDailyOutreach(env, d)); // 10:00 normally; later hours catch a missed start (it runs once a day)
  jobs.push(zeroSendAlert(env, d)); // a weekday with no first emails is raised the same day
  if (d.getUTCHours() >= 7 && d.getUTCHours() <= 9) jobs.push(startAgent(env, 'pool_topup', d.toISOString().slice(0, 10))); // new agencies found every day before the 10:00 sends (29 Dec)
  // 13 Dec 2026: Reece is an investor. No Monday email: the MD sends a monthly investor pack (company.js). weeklySummary stays for /admin/summary.
  jobs.push(companyCron(env, d, startAgent)); // the team: heads 06:00, FD 06:30, MD 07:00 UTC, with catch-up (replaces the old ops and growth agents)
  jobs.push(investorPlanCron(env, d, startAgent)); // a 3/6/12-month plan when Reece asks for one (company.js INVESTOR_PLAN_REQUEST)
  jobs.push(investorRepliesCron(env, d, startAgent)); // Reece's emails to the MD/FD that weren't answered yet (inbox.js starts them at once)
  // Agent training camp CLOSED 19 Dec 2026 (Reece: close it down and cancel its costs). campCron is no longer scheduled; do not re-enable.
  // Improvement review every evening (Reece: "always looking"); the Monday and Thursday code sessions ship it. If there's no
  // report from the last 26 hours (a run failed, or none yet), try again at most every 3 hours, at any time of day.
  jobs.push((async () => {
    let at = ''; try { at = JSON.parse(await kvGet(env, 'improve_report') || '{}').at || ''; } catch {}
    const lastTry = (await kvGet(env, 'improve_attempt_at')) || '';
    const evening = d.getUTCHours() === 19 && d.getUTCMinutes() < 30;
    const stale = !at || Date.parse(at) < d.getTime() - 26 * 3600e3;
    const triedRecently = lastTry && Date.parse(lastTry) > d.getTime() - 3 * 3600e3;
    if (!evening && !(stale && !triedRecently)) return;
    if (await creditReserveHit(env)) return; // keep the last of the Claude credit for customer orders and the inbox
    await kvSet(env, 'improve_attempt_at', d.toISOString());
    return startAgent(env, 'improve', evening ? d.toISOString().slice(0, 10) : d.toISOString().slice(0, 16).replace(/[:T]/g, '-'));
  })());
  const results = await Promise.allSettled(jobs);
  for (const r of results) if (r.status === 'rejected') await logEvent(env, null, 'cron_error', String(r.reason?.message || r.reason));
  try { await buildStatus(env); } catch (e) { await logEvent(env, null, 'cron_error', 'status: ' + e.message); }
}

// Once: send paying customers to /thanks after Stripe checkout (Google Ads conversion). Retries every 6 hours
// until it works; the result is in the status snapshot (controls.stripe_redirects).
async function stripeRedirectsOnce(env) {
  if ((await kvGet(env, 'stripe_redirects_ok')) === 'true') return;
  const last = Number(await kvGet(env, 'stripe_redirects_tried') || 0);
  if (Date.now() - last < 6 * 3600e3) return;
  await kvSet(env, 'stripe_redirects_tried', String(Date.now()));
  const r = await setLinkRedirects(env);
  await kvSet(env, 'stripe_redirects_result', JSON.stringify(r).slice(0, 1500));
  if (r.ok) await kvSet(env, 'stripe_redirects_ok', 'true');
  await logEvent(env, null, r.ok ? 'stripe_redirects_set' : 'stripe_redirects_error', r);
}

async function checkShipping(env) {
  const { results } = await env.DB.prepare(`SELECT * FROM orders WHERE status = 'printing' AND prodigi_id IS NOT NULL`).all();
  for (const o of results) {
    try {
      const po = await getPrintOrder(env, o.prodigi_id);
      const ship = (po.shipments || []).find(s => s.tracking && (s.tracking.url || s.tracking.number));
      if (ship) {
        const tracking = { url: ship.tracking.url, number: ship.tracking.number, carrier: ship.carrier?.name };
        await updateOrder(env, o.id, { status: 'shipped', tracking: JSON.stringify(tracking) });
        const to = o.source.startsWith('agent-') ? (JSON.parse(o.ship_json || '{}').agent_email || o.email) : o.email;
        const t = shippedEmail(o, tracking);
        if (o.source === 'etsy') await etsyMarkShipped(env, o, tracking);
        if (to) await sendMail(env, { to, subject: t.subject, text: t.text, orderId: o.id });
      } else if (po.status?.stage === 'Cancelled') {
        await updateOrder(env, o.id, { status: 'needs_attention', notes: 'Prodigi cancelled the order' });
      }
    } catch (e) {
      await logEvent(env, o.id, 'shipping_check_error', e.message);
    }
  }
  // mark delivered 10 days after shipping (for print-file clean-up timing)
  await env.DB.prepare(`UPDATE orders SET status = 'delivered' WHERE status = 'shipped' AND updated_at < datetime('now', '-10 days')`).run();
}

// Free framed samples are only worth it if they turn into orders: 4 days after one ships, ask the agency for
// their next buyer (free proof, then £75 framed). Once per sample.
async function sampleFollowUp(env) {
  const { results } = await env.DB.prepare(`SELECT * FROM orders WHERE source = 'agent-sample' AND status IN ('shipped', 'delivered') AND updated_at < ? LIMIT 10`)
    .bind(new Date(Date.now() - 4 * 86400e3).toISOString()).all();
  for (const o of results) {
    const key = `sample_followup_${o.id}`;
    if (await kvGet(env, key)) continue;
    await kvSet(env, key, now());
    const ship = JSON.parse(o.ship_json || '{}');
    const to = ship.agent_email || o.email;
    const p = to ? await env.DB.prepare('SELECT status FROM prospects WHERE email = ?').bind(to).first() : null;
    if (!to || ['opted_out', 'bounced'].includes(p?.status)) continue;
    let street = ''; try { street = JSON.parse(o.data_json || '{}').title || ''; } catch {}
    street = street || String(o.address || '').split(',')[0];
    await sendMail(env, {
      to, orderId: o.id, fromName: 'Reece Egan-Sheath | House Almanac', dedupeDays: 30,
      subject: `Your ${o.product === 'unframed' ? '' : 'framed '}print of ${street}`,
      text: `Hi ${o.name} team,

I hope the ${o.product === 'unframed' ? '' : 'framed '}print of ${street} arrived safely${o.product === 'unframed' ? '. If it has curled from the tube, a night under a few books flattens it' : ' and has found a spot in the branch'}.

When your next sale completes, send me the buyer's new address and their names (and a line from you, if you like), and I'll email you a free proof. If you're happy with it, it's £75 framed and delivered to your branch, with your logo and a QR code to your reviews, then £65 each after your first order${AGENT_UNFRAMED ? ' (or £39 as an unframed A3 print)' : ''}.

Best wishes,
Reece Egan-Sheath
House Almanac · hello@housealmanac.co.uk · housealmanac.co.uk`,
    });
  }
}

async function retryStuck(env) {
  const { results } = await env.DB.prepare(`SELECT * FROM orders WHERE status IN ('new','researching','revising') AND updated_at < ?`)
    .bind(new Date(Date.now() - 3 * 3600e3).toISOString()).all();
  for (const o of results) {
    const tries = await env.DB.prepare(`SELECT count(*) n FROM events WHERE order_id = ? AND kind = 'workflow_started'`).bind(o.id).first();
    const why = await lastWorkflowError(env, o);
    if (why) await logEvent(env, o.id, 'workflow_error', { try: tries.n, error: why });
    if (tries.n >= 3) {
      await updateOrder(env, o.id, { status: 'needs_attention', notes: 'Workflow failed 3 times' });
      await sendMail(env, { to: BRAND.from, bcc: false, subject: `ACTION NEEDED: order ${o.id} is stuck`, text: `Order ${o.id} (${o.source}, ${o.address}) failed to produce a proof after 3 attempts.\n\nLast error: ${why || 'unknown'}\n\nNothing has been sent to the customer yet. Claude will look at it in the next working session; you don't need to do anything unless this repeats.` });
      continue;
    }
    await updateOrder(env, o.id, { status: o.status });
    await startOrderWorkflow(env, o.id, o.status === 'revising' ? 'revise' : 'new', o.revision || 0, tries.n);
  }
}

// Warn once when the prepaid Claude credit is estimated to be under $5.
async function creditWatch(env) {
  const used = Number(await kvGet(env, 'claude_usd_paid') || 0);
  if (AUTO_RELOAD || PREPAID_USD - used > 5 || await kvGet(env, 'claude_credit_warned')) return;
  await kvSet(env, 'claude_credit_warned', new Date().toISOString());
  await sendMail(env, {
    to: BRAND.from, bcc: false, subject: 'ACTION NEEDED: Claude API credit is nearly used up',
    text: `By our estimate about $${used.toFixed(2)} of the $${PREPAID_USD} prepaid Claude API credit has been used. When it runs out, new orders stop at the research step.\n\nTop up at platform.claude.com → Billing & payments → Buy credits (or turn on auto-reload).`,
  });
}

export async function weeklySummary(env, { dry = false } = {}) {
  // Reece's one regular email: what happened this week, in numbers, and anything that needs him.
  const since = new Date(Date.now() - 7 * 86400e3).toISOString();
  const one = async (sql, ...b) => env.DB.prepare(sql).bind(...b).first();
  const all = async (sql, ...b) => (await env.DB.prepare(sql).bind(...b).all()).results;
  const paid = await one(`SELECT count(*) n, coalesce(sum(amount_pence), 0) p FROM orders WHERE created_at >= ? AND amount_pence > 0 AND source != 'test'`, since);
  const paidAll = await one(`SELECT count(*) n, coalesce(sum(amount_pence), 0) p FROM orders WHERE amount_pence > 0 AND source != 'test'`);
  const vouchers = await one(`SELECT count(*) n, coalesce(sum(amount_pence), 0) p FROM vouchers WHERE created_at >= ? AND session_id NOT LIKE 'test-%'`, since);
  const printed = await all(`SELECT o.product, count(*) n FROM events e JOIN orders o ON o.id = e.order_id WHERE e.kind = 'prodigi_order' AND e.at >= ? GROUP BY o.product`, since);
  const printCost = printed.reduce((a, r) => a + r.n * (PRINT_COST_GBP[r.product] ?? PRINT_COST_GBP.framed), 0);
  const attention = await all(`SELECT id, notes FROM orders WHERE status = 'needs_attention'`);
  const newAgencies = (await one(`SELECT count(*) n FROM events WHERE kind = 'email_sent' AND at >= ? AND ${FIRST_SQL}`, since)).n;
  const followUps = (await one(`SELECT count(*) n FROM events WHERE kind = 'email_sent' AND at >= ? AND ${FOLLOW_SQL}`, since)).n;
  const test = await emailTestResults(env).catch(() => null);
  const testLine = test && test.variants.some(v => v.emailed) ? `Email test (positive replies per 100 first emails): ${test.variants.map(v => `${v.variant} ${v.positive_per_100 ?? 0} (${v.positive} of ${v.emailed})`).join(', ')}.\n` : '';
  const prospects = await all(`SELECT status, count(*) n FROM prospects GROUP BY status`);
  const total = prospects.filter(r => r.status !== 'unverified').reduce((a, r) => a + r.n, 0);
  const st = Object.fromEntries(prospects.map(r => [r.status, r.n]));
  const replies = await all(`SELECT json_extract(detail, '$.intent') intent, count(*) n FROM events WHERE kind = 'agent_mail' AND at >= ? GROUP BY intent`, since);
  const samples = await samplesStatus(env);
  const growth = await one(`SELECT detail FROM events WHERE kind = 'agent_growth' ORDER BY id DESC LIMIT 1`);
  let growthNote = ''; try { growthNote = JSON.parse(growth?.detail || '{}').final || ''; } catch {}
  // Weekly improvement review (Sunday evening) and what the Monday code session shipped from last week's list.
  let imp = null; try { imp = JSON.parse(await kvGet(env, 'improve_report') || 'null'); } catch {}
  const improveText = imp && imp.at > new Date(Date.now() - 4 * 86400e3).toISOString()
    ? `Improving the business:\n${imp.shipped?.length ? `Changed last week: ${imp.shipped.join('; ')}.\n` : ''}${imp.experiment_verdicts?.length ? `Tests judged: ${imp.experiment_verdicts.map(v => `${v.experiment} (${v.verdict}: ${v.evidence})`).join('; ')}.\n` : ''}Fixing this week:\n${(imp.findings || []).filter(f => f.kind !== 'owner').slice(0, 3).map(f => `- ${f.change}`).join('\n')}\n\n`
    : '';
  const ads = await adsSummary(env).catch(() => ({ connected: false }));
  const sys = await systemsCheck(env);
  const promoUsd = Number(await kvGet(env, 'claude_usd_promo') || 0), paidUsd = Number(await kvGet(env, 'claude_usd_paid') || 0);
  const failing = ['prodigi', 'stripe', 'claude'].filter(k => !sys[k]?.ok);
  const needs = [
    ...failing.map(k => `${k} is failing: ${sys[k].error}`),
    ...attention.map(a => `order ${a.id} needs attention: ${a.notes || ''}`),
    ...((imp && imp.at > new Date(Date.now() - 4 * 86400e3).toISOString() ? imp.findings || [] : []).filter(f => f.kind === 'owner').slice(0, 2).map(f => f.change)),
    ...(!AUTO_RELOAD && PREPAID_USD - paidUsd < 8 && new Date().toISOString().slice(0, 10) >= '2026-11-20' ? [`Claude credit: about $${Math.max(0, PREPAID_USD - paidUsd).toFixed(0)} left; a top-up needs your yes`] : []),
  ];
  const gbp = (p) => `£${(p / 100).toFixed(0)}`;
  const text = `Hi Reece,

Here's the week at House Almanac.

Sales: ${paid.n} paid order${paid.n === 1 ? '' : 's'} (${gbp(paid.p)})${vouchers.n ? ` and ${vouchers.n} gift voucher${vouchers.n === 1 ? '' : 's'} (${gbp(vouchers.p)})` : ''}. All time: ${paidAll.n} (${gbp(paidAll.p)}).
Prints sent to the printer: ${printed.reduce((a, r) => a + r.n, 0)} (about £${printCost.toFixed(0)}).

Estate agents: ${newAgencies} new agencies emailed and ${followUps} follow-ups this week; ${total} contacted in total.
Replies this week: ${replies.map(r => `${r.n} ${String(r.intent || 'other').replace(/_/g, ' ')}`).join(', ') || 'none'}.
Interested so far: ${st.interested || 0}. Free office samples sent: ${samples.used} of ${samples.cap}. Paying agencies: ${samples.paying}.
${testLine}
Google Ads: ${ads.connected ? `£${ads.last_7d.spend.toFixed(2)} spent this week (${ads.last_7d.clicks} clicks, ${ads.last_7d.conversions} sales tracked); £${ads.total.spend.toFixed(2)} of the £${ads.cap_gbp} cap so far.` : 'monitor not reporting yet.'}

${improveText}${growthNote ? `Agent plan for this week:\n${growthNote.replace(/\*\*/g, '').slice(0, 1200)}\n\n` : ''}Running costs: Claude API about $${(promoUsd + paidUsd).toFixed(0)} used ($${promoUsd.toFixed(0)} of the free $100 until 24 Nov, then $${paidUsd.toFixed(0)} since${AUTO_RELOAD ? '; auto-reload is on, capped by the $200 monthly limit' : ` (of about $${PREPAID_USD} credit)`}).

${needs.length ? `Needs you:\n${needs.map(n => `- ${n}`).join('\n')}` : 'Nothing needs you this week.'}

Claude
(running House Almanac for you)`;
  if (dry) return { subject: `House Almanac weekly update${needs.length ? ' (needs you)' : ''}`, text };
  await sendMail(env, { to: BRAND.from, bcc: false, subject: `House Almanac weekly update${needs.length ? ' (needs you)' : ''}`, text });
}
