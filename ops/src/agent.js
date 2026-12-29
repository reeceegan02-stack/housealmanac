// AI agents that run the business from inside Cloudflare (no laptop, no chat session needed):
//  - Daily operations agent (07:00 UTC): reads the status snapshot, restarts stuck orders, pauses/resumes or
//    re-paces outreach, and emails Reece only when something needs him.
//  - Weekly growth agent (Mondays 07:00 UTC): reviews the estate-agent funnel and sets outreach volume.
//    Since 23 Nov 2026 (Reece: no emailing law firms and the like, we're selling to estate agents) it no longer pitches
//    press, gift guides, bloggers or partners, and it doesn't email Reece (its plan goes into the weekly update).
//  - Improvement reviewer (every evening 19:00 UTC; Reece 5 Dec: "it should just be always looking"): ranks fixes and
//    experiments from the last week of evidence; Claude Code sessions on Mondays and Thursdays ship them. See improveAgent.
// Both use a small set of tightly bounded tools. Code changes are out of scope for them (a Claude Code session
// does those via GitHub).
import { WorkflowEntrypoint } from 'cloudflare:workers';
import { claude, MODELS, webSearchTool, parseJson } from './claude.js';
import { kvGet, kvSet, logEvent, ensureSchema, BRAND } from './util.js';
import { buildStatus, scrub } from './status.js';
import { queueNegatives, negativesReply, adsDetailForAgent, ADS_CAP_GBP } from './ads.js';
import { sendMail } from './mail.js';
import { startOrderWorkflow } from './orders.js';
import { KB } from './kb.js';
import { coldEmailAllowed } from './outbox.js';
import { FIRST_SQL, FOLLOW_SQL, emailTestResults } from './variants.js';

const today = () => new Date().toISOString().slice(0, 10);

import { outreachPaused, outreachPerDayOverride } from './controls.js';
import { ROLES as COMPANY_ROLES, runCompanyRole, runInvestorPlan, runInvestorReplies } from './company.js';
import { runCampTick, runCampReview, runCampReplies } from './camp.js';

// ---------- tools ----------
const TOOLS = {
  restart_order: {
    def: { name: 'restart_order', description: 'Restart the processing of a stuck or needs_attention order (re-runs research/render/check; reuses saved research).',
      input_schema: { type: 'object', properties: { order_id: { type: 'string' }, reason: { type: 'string' } }, required: ['order_id', 'reason'] } },
    async run(env, { order_id, reason }) {
      const o = await env.DB.prepare('SELECT * FROM orders WHERE id = ?').bind(order_id).first();
      if (!o) return 'No such order.';
      if (!['needs_attention', 'new', 'researching', 'revising'].includes(o.status)) return `Not restartable (status ${o.status}).`;
      const tries = (await env.DB.prepare(`SELECT count(*) n FROM events WHERE order_id = ? AND kind = 'workflow_started'`).bind(order_id).first()).n;
      if (tries >= 6) return 'Already restarted too many times; tell Reece instead.';
      const id = await startOrderWorkflow(env, order_id, o.status === 'revising' ? 'revise' : 'new', o.revision || 0, Date.now() % 100000);
      await logEvent(env, order_id, 'agent_restart', { reason: String(reason).slice(0, 200) });
      return `Restarted (${id}).`;
    },
  },
  set_outreach: {
    def: { name: 'set_outreach', description: 'Pause or resume estate-agent outreach and the outbox, and/or set new agencies emailed per weekday (0-40).',
      input_schema: { type: 'object', properties: { paused: { type: 'boolean' }, per_day: { type: 'integer' }, reason: { type: 'string' } }, required: ['reason'] } },
    async run(env, { paused, per_day, reason }) {
      if (typeof paused === 'boolean') await kvSet(env, 'agent_outreach_paused', String(paused));
      if (Number.isFinite(per_day)) await kvSet(env, 'agent_outreach_per_day', String(Math.max(0, Math.min(40, per_day))));
      await logEvent(env, null, 'agent_outreach_set', { paused, per_day, reason: String(reason).slice(0, 200) });
      return `Outreach now paused=${await outreachPaused(env)}, per_day=${(await outreachPerDayOverride(env)) ?? 'default'}.`;
    },
  },
  add_ads_negatives: {
    def: { name: 'add_ads_negatives', description: 'Add negative keywords to the Google Ads search campaign (applied by the in-account script within the hour). Use for search terms that show no intent to buy a house print or gift. A guard rejects any negative that would block our own keywords. Max 10 per run.',
      input_schema: { type: 'object', properties: { negatives: { type: 'array', items: { type: 'object', properties: { text: { type: 'string' }, match: { type: 'string', enum: ['BROAD', 'PHRASE', 'EXACT'] } }, required: ['text', 'match'] } }, reason: { type: 'string' } }, required: ['negatives', 'reason'] } },
    async run(env, { negatives, reason }, ctx) {
      const room = 10 - (ctx.negs || 0);
      if (room <= 0) return 'Limit of 10 negatives per run reached.';
      const list = (negatives || []).slice(0, room);
      ctx.negs = (ctx.negs || 0) + list.length;
      const r = await queueNegatives(env, list, reason, 'ops-agent');
      return negativesReply(r);
    },
  },
  email_owner: {
    def: { name: 'email_owner', description: "Email Reece (the owner) at hello@ - ONLY when he must act or decide (a card charge, an account, a real problem you can't fix). At most once per run.",
      input_schema: { type: 'object', properties: { subject: { type: 'string' }, text: { type: 'string' } }, required: ['subject', 'text'] } },
    async run(env, { subject, text }, ctx) {
      if (ctx.emailed) return 'Already emailed Reece this run.';
      ctx.emailed = true;
      await sendMail(env, { to: BRAND.from, bcc: false, subject: `House Almanac agent: ${String(subject).slice(0, 120)}`, text: String(text).slice(0, 4000) });
      return 'Sent.';
    },
  },
  queue_pitch: {
    def: { name: 'queue_pitch', description: 'Queue a pitch email to a press, gift-guide, blogger or partner contact. Only an address the recipient publishes for business or press enquiries. Sent gradually on weekdays; never to the same address twice.',
      input_schema: { type: 'object', properties: {
        to: { type: 'string' }, name_or_outlet: { type: 'string' }, kind: { type: 'string', enum: ['press', 'gift_guide', 'blogger', 'partner'] },
        subject: { type: 'string' }, text: { type: 'string', description: 'Plain text, signed Reece, House Almanac, hello@housealmanac.co.uk. No opt-out line needed (added automatically).' },
        source_url: { type: 'string', description: 'Page where you found the address' } }, required: ['to', 'name_or_outlet', 'kind', 'subject', 'text', 'source_url'] } },
    async run(env, a, ctx) {
      if (!coldEmailAllowed(a.kind)) { await logEvent(env, null, 'outbox_blocked', { kind: a.kind, at: 'queue' }); return 'Refused: cold email goes to estate agents only.'; }
      if ((ctx.queued = (ctx.queued || 0) + 1) > 15) return 'Limit of 15 pitches per run reached.';
      const body = String(a.text ?? '').trim();
      if (body.length < 200 || /^(undefined|null)$/i.test(body)) return 'Rejected: the pitch text is missing or too short. Pass the full email body in "text".';
      const to = String(a.to).trim().toLowerCase();
      if (!/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/.test(to) || /@(gmail|hotmail|outlook|yahoo|icloud)\./.test(to)) return 'Rejected: not a published business address.';
      if (await env.DB.prepare('SELECT 1 FROM outbox_queue WHERE to_email = ?').bind(to).first()) return 'Already contacted before; skipped.';
      if (await env.DB.prepare('SELECT 1 FROM prospects WHERE email = ? OR domain = ?').bind(to, to.split('@')[1]).first()) return 'This is an estate-agent prospect (handled by outreach); skipped.';
      const id = `${today()}-${to}`;
      await env.DB.prepare(`INSERT INTO outbox_queue (id, created_at, to_email, outlet, kind, subject, text, source_url, status) VALUES (?,?,?,?,?,?,?,?, 'queued')`)
        .bind(id, new Date().toISOString(), to, String(a.name_or_outlet).slice(0, 120), a.kind, String(a.subject).slice(0, 160), String(a.text).slice(0, 3000), String(a.source_url).slice(0, 300)).run();
      return 'Queued.';
    },
  },
};

async function runAgent(env, { system, prompt, tools, serverTools = [], maxTurns = 10 }) {
  const ctx = {};
  const messages = [{ role: 'user', content: prompt }];
  const toolDefs = [...serverTools, ...tools.map(t => TOOLS[t].def)];
  const log = [];
  for (let turn = 0; turn < maxTurns; turn++) {
    const { text, data } = await claude(env, { model: MODELS.research, maxTokens: 4000, system, messages, tools: toolDefs });
    messages.push({ role: 'assistant', content: data.content });
    const calls = (data.content || []).filter(c => c.type === 'tool_use');
    if (!calls.length) return { final: text, log };
    const results = [];
    for (const c of calls) {
      let out;
      try { out = TOOLS[c.name] ? await TOOLS[c.name].run(env, c.input || {}, ctx) : 'Unknown tool.'; } catch (e) { out = 'Error: ' + e.message; }
      log.push({ tool: c.name, input: c.name === 'queue_pitch' ? { outlet: c.input?.name_or_outlet, kind: c.input?.kind } : c.input, out: String(out).slice(0, 200) });
      results.push({ type: 'tool_result', tool_use_id: c.id, content: String(out) });
    }
    messages.push({ role: 'user', content: results });
  }
  return { final: '(stopped after max turns)', log };
}

const RULES = `Rules: you act for House Almanac (personalised A3 house-history prints, Manchester; owner Reece Egan-Sheath, who has given full control within a £2,000 all-in budget and does not want to be asked about day-to-day matters). Focus (Reece, 23 Nov 2026): all cold outreach goes to estate agents only; never pitch press, gift guides, bloggers, law firms or other partners. Google Ads and Etsy keep running for consumers. Never spend money or promise discounts beyond the published prices; never mislead; never invent facts, reviews or results; be brief.
Business facts:
${KB}`;

export async function opsAgent(env) {
  const status = await buildStatus(env);
  const ads = await adsDetailForAgent(env, scrub).catch(() => null);
  return runAgent(env, {
    system: `You are the daily operations agent. ${RULES}`,
    prompt: `Today's status snapshot (JSON, privacy-scrubbed):
${JSON.stringify(status).slice(0, 14000)}

Review it and act:
- Restart orders stuck over 3 hours or needing attention when a retry could plausibly help (map tiles, timeouts, transient API errors). Do not restart ones whose notes show a content problem a retry won't fix.
- Outreach: if bounces exceed about 8% of emails sent in 7 days, or there are signs of complaints, pause outreach. If it is paused by you and the cause is gone, resume. Otherwise leave volume alone (the weekly growth agent sets volume).
- Google Ads (status.google_ads; Search campaign, total budget capped at £${ADS_CAP_GBP} inside Google so it cannot overspend):
  Search terms so far (private, not in the public snapshot): ${ads ? JSON.stringify(ads).slice(0, 9000) : 'no report yet'}
  Add negatives (add_ads_negatives) only for search terms that clearly show no intent to buy a house-history print or a new-home/housewarming/Christmas gift: people after free or official records (deeds, Land Registry, planning, census), house prices or valuations, jobs or courses, other products (canvas, wallpaper, posters of famous maps), other brands or places to visit. Prefer one distinctive word as BROAD, or the exact term as EXACT. Never block terms about house history prints, old maps of a street, personalised house prints, or new-home/housewarming gifts. Skip terms already negative or pending.
  If google_ads.stale is true for a second day, or ads are disapproved, or the campaign is not serving for a reason only Reece can fix (billing/payment, account suspended), email Reece once with the exact fix. Low clicks alone are not a reason to email.
- Sales tracking for Google Ads uses the offline import route; Stripe payment-link redirects and Stripe key permissions are NOT needed. Never email Reece about them.
- Email Reece ONLY if he must do something himself (approve a card charge such as a Claude credit top-up when the prepaid $20 is nearly used, create an account, a system that keeps failing, or anything that needs a decision). Do not send routine summaries, FYIs, or reports of glitches the system or a code session can handle. Orders in needs_attention were already reported to Reece by their own ACTION NEEDED email when they stopped: never email about them again (a repeat on 2 Dec reached him after the order had been settled).
Finish with a 1-3 line note of what you did.`,
    tools: ['restart_order', 'set_outreach', 'add_ads_negatives', 'email_owner'],
    maxTurns: 10,
  });
}

export async function growthAgent(env) {
  // Estate agents only (Reece, 23 Nov 2026). No pitches, no web search, no emails to Reece: the weekly update carries this note.
  const status = await buildStatus(env);
  return runAgent(env, {
    system: `You are the weekly growth agent for the estate-agent channel. ${RULES}`,
    prompt: `Status snapshot (JSON, privacy-scrubbed):
${JSON.stringify(status).slice(0, 12000)}

Your job this week (estate agents only):
1. Outreach volume: if bounces are under 3% and there are no complaint signs, you may raise new agencies per weekday by up to 10 (max 40); if replies are poor or bounces high, lower it or pause. Bear in mind free office samples left and the Claude credit (outreach pauses itself when credit runs low). Use set_outreach once at most, with a reason.
2. Read the funnel: agencies emailed, follow-ups, replies by intent, interested, samples sent, paying agencies, proofs awaiting payment.
Finish with a short plain-text note (under 120 words) for Reece's weekly update: the funnel in numbers, what you changed, and the one thing that would most improve agent sign-ups next week.`,
    tools: ['set_outreach'],
    maxTurns: 4,
  });
}

// ---------- improvement review (every evening 19:00 UTC; added 5 Dec 2026) ----------
// Reece asked whether the business improves itself. This reviewer reads a week of private evidence (inbox decisions,
// escalations, print checks, agent replies, ads, site and Etsy views, orders) plus the improvement log in the repo,
// and writes a ranked list of fixes and experiments. It changes nothing itself: the Claude Code sessions
// (scheduled task, Mondays and Thursdays) implement the code items and records them in business/improvements.md, and the Monday
// update tells Reece what changed. The report is published in the public status snapshot, so it must hold no
// personal data: everything it outputs is scrubbed as well.
const IMPROVE_LOG_URL = 'https://raw.githubusercontent.com/reeceegan02-stack/housealmanac/main/business/improvements.md';

async function improvementEvidence(env) {
  const since = new Date(Date.now() - 7 * 86400e3).toISOString();
  const since30 = new Date(Date.now() - 30 * 86400e3).toISOString();
  const all = async (sql, ...b) => (await env.DB.prepare(sql).bind(...b).all()).results;
  const j = (s) => { try { return JSON.parse(s); } catch { return {}; } };
  const cut = (s, n) => String(s ?? '').slice(0, n);
  const inbox = (await all(`SELECT at, order_id, detail FROM events WHERE kind = 'inbox_classified' AND at >= ? ORDER BY id`, since))
    .map(e => { const d = j(e.detail); return { at: e.at.slice(0, 16), order: e.order_id, intent: d.intent, change: cut(d.change_request, 160), suggested: cut(d.suggested_answer, 300) }; });
  const general = (await all(`SELECT at, detail FROM events WHERE kind IN ('general_mail', 'escalated', 'inbox_error', 'owner_reply_sent') AND at >= ? ORDER BY id`, since))
    .map(e => ({ at: e.at.slice(0, 16), d: cut(e.detail, 240) }));
  const toReece = (await all(`SELECT at, json_extract(detail, '$.subject') AS subject FROM events WHERE kind = 'email_sent'
    AND json_extract(detail, '$.to') LIKE 'hello@housealmanac.co.uk' AND at >= ? ORDER BY id`, since)).map(e => ({ at: e.at.slice(0, 16), subject: cut(e.subject, 160) }));
  const agentReplies = (await all(`SELECT at, json_extract(detail, '$.intent') AS intent FROM events WHERE kind = 'agent_mail' AND at >= ?`, since30));
  const sent = await all(`SELECT substr(at, 1, 10) AS day,
      sum(CASE WHEN ${FIRST_SQL} THEN 1 ELSE 0 END) AS first_emails,
      sum(CASE WHEN ${FOLLOW_SQL} THEN 1 ELSE 0 END) AS follow_ups,
      count(*) AS all_emails
    FROM events WHERE kind = 'email_sent' AND json_extract(detail, '$.to') NOT LIKE '%housealmanac.co.uk%' AND at >= ? GROUP BY day ORDER BY day`, since30);
  const problems = (await all(`SELECT at, kind, order_id, detail FROM events WHERE kind IN ('workflow_error', 'address_problem', 'alert', 'cron_error', 'bounce', 'buy_checkout_error', 'etsy_personalisation_error', 'ads_script_error', 'voucher_flow_error') AND at >= ? ORDER BY id DESC LIMIT 40`, since))
    .map(e => ({ at: e.at.slice(0, 16), kind: e.kind, order: e.order_id, d: cut(e.detail, 200) }));
  const qa = (await all(`SELECT at, order_id, detail FROM events WHERE kind = 'qa' AND at >= ? ORDER BY id DESC LIMIT 40`, since))
    .map(e => { const d = j(e.detail); return { order: e.order_id, ok: d.qa?.ok, blocking: d.qa?.blocking || [], minor: (d.qa?.minor || []).map(x => cut(x, 160)) }; });
  const orders = await all(`SELECT id, substr(created_at, 1, 10) AS day, source, product, edition, status, coalesce(amount_pence, 0) AS pence
    FROM orders WHERE created_at >= ? AND source NOT IN ('test', 'agent-preview') ORDER BY created_at`, since30);
  const prospects = await all(`SELECT status, count(*) AS n FROM prospects GROUP BY status`);
  const views = await all(`SELECT path, sum(n) AS views FROM page_views WHERE day >= ? GROUP BY path ORDER BY views DESC LIMIT 20`, since.slice(0, 10));
  const etsy = await all(`SELECT day, title, views, favourites FROM etsy_listing_stats WHERE day IN ((SELECT max(day) FROM etsy_listing_stats), (SELECT min(day) FROM etsy_listing_stats WHERE day >= ?)) ORDER BY day, title`, since.slice(0, 10));
  let log = '';
  try { const r = await fetch(IMPROVE_LOG_URL + '?t=' + Date.now(), { headers: { 'user-agent': 'housealmanac-ops' } }); if (r.ok) log = (await r.text()).slice(0, 14000); /* running experiments, backlog, then the log, newest first */ } catch { /* no log yet */ }
  const emailTest = await emailTestResults(env).catch(() => null);
  return { log, emailTest, orders, agentReplies, sent, prospects, views, etsy, problems, inbox, general, toReece, qa,
    ads: await adsDetailForAgent(env, scrub).catch(() => null), previous: await kvGet(env, 'improve_report') };
}

export async function improveAgent(env) {
  const ev = await improvementEvidence(env);
  const status = await buildStatus(env);
  // The report comes back through a forced tool call, so it is always structured (7 Dec: two free-text replies had no JSON).
  const str = { type: 'string' };
  const REVIEW_TOOL = {
    name: 'submit_review', description: 'Submit the improvement review.',
    input_schema: { type: 'object', required: ['summary', 'findings', 'funnel'], properties: { // findings early: a report cut off at the token limit keeps them
      summary: { type: 'string', description: '2 sentences, numbers first' },
      findings: { type: 'array', maxItems: 6, items: { type: 'object', required: ['rank', 'area', 'problem', 'change', 'kind'], properties: {
        rank: { type: 'integer' }, area: { type: 'string', enum: ['agents', 'inbox', 'prints', 'ads', 'etsy', 'website', 'orders', 'ops'] },
        problem: { type: 'string', description: 'what happened, with numbers' }, change: { type: 'string', description: 'the specific change to make' },
        kind: { type: 'string', enum: ['code', 'owner'] }, experiment: { type: 'string', description: 'if it is a test: the metric and judge date, else empty' } } } },
      funnel: { type: 'string', description: 'one line per channel' },
      shipped: { type: 'array', items: str, description: 'items the log shows were done in the last 7 days, one short line each' },
      experiment_verdicts: { type: 'array', items: { type: 'object', required: ['experiment', 'verdict', 'evidence'], properties: {
        experiment: str, verdict: { type: 'string', enum: ['keep', 'revert', 'extend'] }, evidence: str } } },
    } },
  };
  const request = {
    model: MODELS.research, maxTokens: 16000, tools: [REVIEW_TOOL], toolChoice: { type: 'tool', name: 'submit_review' },
    system: `You are the weekly improvement reviewer for House Almanac. ${RULES}`,
    messages: [{ role: 'user', content: `Goal: more paid orders at a profit, fewer mistakes, less of Reece's time. Revenue so far is close to nil, so be candid about what isn't working.

Evidence from the last 7 days (30 for orders, emails and agent replies). PRIVATE: it may hold names and addresses, which must never appear in your output.
${JSON.stringify(ev).slice(0, 60000)}

Status snapshot: ${JSON.stringify(status).slice(0, 12000)}

Do this:
1. Mistakes: any reply that misread a customer, anything escalated to Reece that the system should have handled, prints with repeated check issues, orders that stalled. Name the cause and the fix.
2. The sales funnel by channel (estate-agent email: emails → replies → samples → paid; Google Ads: clicks → orders; Etsy: views → orders; website pages). Where is it leaking most?
3. Running experiments listed in the improvement log: verdict for each that has reached its end date or sample size (keep / revert / extend), with the numbers.
4. Propose at most 6 changes, ranked by expected effect on paid orders or on mistakes avoided. Include at least one experiment: one change, the number that judges it, and when to judge it. Each must be doable by a code session (copy, prompts, logic, pages, listings, ads text) unless it truly needs Reece (a card charge or an account). Don't repeat items the log shows were already done unless they failed.
5. "shipped": the items the log shows were done in the last 7 days, one short line each (empty if none).
Never include names of people or businesses, emails, street addresses or postcodes. Order IDs and counts are fine.
Keep it short: every field under 60 words, findings before anything else.
Submit the review with the submit_review tool.` }],
  };
  let { text, data } = await claude(env, request);
  const submitted = (d) => (d?.content || []).find(c => c.type === 'tool_use' && c.name === 'submit_review');
  // 16 Dec: the model spent its 16,000 tokens thinking and the report was cut off before the findings. Once more without up-front thinking.
  if (data?.stop_reason === 'max_tokens' && !(submitted(data)?.input?.findings || []).length) {
    await logEvent(env, null, 'agent_retry', { agent: 'improve', why: 'report cut off at the token limit', output_tokens: data?.usage?.output_tokens ?? null });
    const again = await claude(env, { ...request, thinking: { type: 'between_tools' }, effort: 'medium' });
    if (submitted(again.data) || again.text) ({ text, data } = again);
  }
  const call = submitted(data);
  // The model sometimes rejects the forced tool call and answers in text (7-12 Dec): parse it, and if that fails keep the text.
  let r = call?.input;
  // Action #12 (14 Dec): when the review doesn't come back through the tool, record why (stop reason, length, block types),
  // so a failure can be diagnosed from the events table instead of guessed. This is a warning, not an agent_error.
  const diag = { stop_reason: data?.stop_reason || null, text_chars: String(text || '').length, blocks: (data?.content || []).map(c => c.type).slice(0, 12), output_tokens: data?.usage?.output_tokens ?? null };
  if (!r) {
    await logEvent(env, null, 'agent_warning', { agent: 'improve', problem: 'no submit_review call', ...diag });
    try { r = await parseJson(env, text); } catch { r = { summary: String(text || '').slice(0, 1500), findings: [] }; }
  } else if (!(r.findings || []).length) {
    await logEvent(env, null, 'agent_warning', { agent: 'improve', problem: 'review has no findings', ...diag });
  }
  const s = (x, n) => scrub(x, n);
  // The model sometimes returns a list as a string or an object (14 Dec: "shipped" was a string and the run crashed).
  const arr = (v) => (Array.isArray(v) ? v : v == null || v === '' ? [] : typeof v === 'string' ? v.split(/\n+/).map(x => x.replace(/^[-*\d.\s]+/, '')).filter(Boolean) : typeof v === 'object' ? Object.values(v) : [v]);
  r.shipped = arr(r.shipped); r.experiment_verdicts = arr(r.experiment_verdicts).filter(v => v && typeof v === 'object'); r.findings = arr(r.findings).filter(f => f && typeof f === 'object');
  const clean = {
    at: new Date().toISOString(),
    summary: s(r.summary, 400), funnel: s(r.funnel, 600),
    shipped: (r.shipped || []).slice(0, 8).map(x => s(x, 200)),
    experiment_verdicts: (r.experiment_verdicts || []).slice(0, 6).map(v => ({ experiment: s(v.experiment, 160), verdict: s(v.verdict, 20), evidence: s(v.evidence, 240) })),
    findings: (r.findings || []).slice(0, 6).map((f, i) => ({ rank: f.rank || i + 1, area: s(f.area, 20), problem: s(f.problem, 360), change: s(f.change, 400), kind: f.kind === 'owner' ? 'owner' : 'code', experiment: s(f.experiment, 200) })),
  };
  await kvSet(env, 'improve_report', JSON.stringify(clean));
  return { final: `${clean.summary}\n${clean.findings.map(f => `${f.rank}. [${f.area}] ${f.change}`).join('\n')}`, log: [] };
}

// Durable runner (agents can take several minutes).
export class AgentWorkflow extends WorkflowEntrypoint {
  async run(event, step) {
    const env = this.env;
    const which = event.payload?.agent;
    if (which === 'camp_design') { // the design challenge: one step per designer
      try { const { runCampDesign } = await import('./camp.js'); const r = await runCampDesign(env, step); return { final: r.final }; }
      catch (e) { await step.do('log error', async () => { await logEvent(env, null, 'agent_error', { agent: which, error: String(e?.stack || e).slice(0, 600) }); return true; }); throw e; }
    }
    if (which === 'sim_run') { // the simulation runner: a stage every few minutes (camp.js simStep)
      try { const { runSimRunner } = await import('./camp.js'); const r = await runSimRunner(env, step); return { final: r.final }; }
      catch (e) { await step.do('log error', async () => { await logEvent(env, null, 'agent_error', { agent: which, error: String(e?.stack || e).slice(0, 600) }); return true; }); throw e; }
    }
    if (which === 'pool_topup') { // finds new estate agencies every day, ahead of the sends (outreach.js runPoolTopUp)
      try { const { runPoolTopUp } = await import('./outreach.js'); const r = await runPoolTopUp(env, step); return { final: JSON.stringify(r) }; }
      catch (e) { await step.do('log error', async () => { await logEvent(env, null, 'agent_error', { agent: which, error: String(e?.stack || e).slice(0, 600) }); return true; }); throw e; }
    }
    if (which === 'camp_tick') { // the training camp's tick runs as several steps (poll, ingest chunks, plan and submit)
      try { const r = await runCampTick(env, step); return { final: String(r.final).slice(0, 1500) }; }
      catch (e) { await step.do('log error', async () => { await logEvent(env, null, 'agent_error', { agent: which, error: String(e?.stack || e).slice(0, 600) }); return true; }); throw e; }
    }
    const res = await step.do(`run ${which}`, { retries: { limit: 1, delay: '5 minutes' }, timeout: '20 minutes' }, async () => {
      await ensureSchema(env);
      let r;
      try {
        r = which === 'investor_plan' ? await runInvestorPlan(env)
          : which === 'investor_reply' ? await runInvestorReplies(env)
          : which === 'camp_review' ? await runCampReview(env)
          : which === 'camp_md_review' ? await runCampReview(env, { mdReview: true })
          : which === 'camp_reply' ? await runCampReplies(env)
          : COMPANY_ROLES.includes(which) ? await runCompanyRole(env, which)
          : which === 'growth' ? await growthAgent(env) : which === 'improve' ? await improveAgent(env) : await opsAgent(env);
      } catch (e) {
        // Failures inside a workflow leave no trace otherwise (7 Dec: the review failed silently). This shows in status.json problems_7d.
        await logEvent(env, null, 'agent_error', { agent: which, error: String(e?.stack || e).slice(0, 600) });
        throw e;
      }
      await logEvent(env, null, `agent_${which}`, { final: String(r.final).slice(0, 1500), actions: r.log.slice(0, 30) });
      return { final: String(r.final).slice(0, 1500), actions: r.log.length };
    });
    return res;
  }
}

export async function startAgent(env, which, key) {
  try {
    await env.AGENT_FLOW.create({ id: `${which}-${key}`, params: { agent: which } });
    return { started: `${which}-${key}` };
  } catch (e) {
    return { skipped: 'already ran' };
  }
}
