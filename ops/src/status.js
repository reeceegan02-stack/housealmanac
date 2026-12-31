// Public, privacy-safe status snapshot for the maintenance agents (no names, emails, addresses or amounts per
// customer). Rebuilt by the cron every 30 minutes and served from cache at /status.json, so the endpoint can't
// be used to run up costs. A GitHub Action copies it into the "Ops status" issue, where the agents read it.
import { kvGet, kvSet, CODE_VERSION } from './util.js';
import { systemsCheck } from './check.js';
import { samplesStatus, AREAS } from './outreach.js';
import { adsSummary } from './ads.js';
import { emailTestResults, FIRST_SQL, FOLLOW_SQL, POSITIVE } from './variants.js';
import { companySnapshot, TEST_CLICK_SQL } from './company.js';

const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const POSTCODE = /\b[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}\b/gi;
const STREETISH = /\b\d+[A-Za-z]?\s+[A-Z][a-z]+(\s+[A-Z][a-z]+)*\s+(Street|St|Road|Rd|Lane|Ln|Avenue|Ave|Close|Drive|Dr|Way|Grove|Place|Terrace|Crescent|Court|Gardens|Square|Hill|Row|Walk|Mews)\b/g;
export const scrub = (s, n = 180) => String(s ?? '').replace(EMAIL, '[email]').replace(POSTCODE, '[postcode]').replace(STREETISH, '[address]').slice(0, n);

// Also removes the order's own address words (the snapshot is public).
export function scrubOrder(s, order, n = 220) {
  let t = String(s ?? '');
  for (const part of String(order?.address || '').split(/[,\n]+/).map(x => x.trim()).filter(x => x.length >= 3)) {
    t = t.split(part).join('[address]');
    for (const w of part.split(/\s+/).filter(w => w.length >= 4 && !/^(street|road|lane|avenue|close|drive)$/i.test(w))) t = t.replace(new RegExp(w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), '[address]');
  }
  return scrub(t, n);
}

// The snapshot is public, and the team's reports and actions are free text: take out agency names an agent wrote by mistake
// (17 Dec 2026). Multi-word names are matched for every agency on the list, single words only for the engaged ones, so
// ordinary words survive. The camp section is left alone (its candidates and cases aren't our agencies).
export function agencyNameRe(rows) {
  const names = new Set();
  for (const r of rows || []) {
    const n = String(r.agency || '').trim();
    if (n.length < 5 || (!/\s/.test(n) && !r.engaged)) continue;
    names.add(n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s*&\s*|\s+and\s+/gi, '\\s*(?:&|and)\\s*').replace(/ /g, '\\s+'));
  }
  return names.size ? new RegExp(`(?<![\\w])(?:${[...names].sort((a, b) => b.length - a.length).join('|')})(?![\\w])`, 'gi') : null;
}
export const redactDeep = (x, re) => !re ? x : typeof x === 'string' ? x.replace(re, '[agency]') : Array.isArray(x) ? x.map(v => redactDeep(v, re))
  : x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).map(([k, v]) => [k, redactDeep(v, re)])) : x;

// Why the order's latest workflow run failed (Cloudflare Workflows keeps the error on the instance).
export async function lastWorkflowError(env, order) {
  try {
    const ev = await env.DB.prepare(`SELECT detail FROM events WHERE order_id = ? AND kind = 'workflow_started' ORDER BY id DESC LIMIT 1`).bind(order.id).first();
    if (!ev?.detail) return null;
    const st = await (await env.ORDER_FLOW.get(String(ev.detail).replace(/^"|"$/g, ''))).status();
    return st?.error ? scrubOrder(`${st.status}: ${st.error.name || ''} ${st.error.message || ''}`, order) : (st?.status || null);
  } catch (e) { return 'unavailable: ' + scrub(e.message, 80); }
}

export async function buildStatus(env) {
  const since7 = new Date(Date.now() - 7 * 86400e3).toISOString();
  const since30 = new Date(Date.now() - 30 * 86400e3).toISOString();
  const q = async (sql, ...b) => (await env.DB.prepare(sql).bind(...b).all()).results;
  const one = async (sql, ...b) => env.DB.prepare(sql).bind(...b).first();

  const sys = await systemsCheck(env).catch(e => ({ ok: false, error: e.message }));
  const status = {
    generated_at: new Date().toISOString(),
    version: CODE_VERSION,
    systems: { ok: sys.ok, prodigi: sys.prodigi?.ok, stripe: sys.stripe?.ok, claude: sys.claude?.ok, etsy_connected: !!sys.etsy?.connected,
      errors: ['prodigi', 'stripe', 'claude'].filter(k => sys[k] && !sys[k].ok).map(k => `${k}: ${scrub(sys[k].error, 140)}`) },
    orders: {
      by_status_30d: await q(`SELECT source, status, count(*) n FROM orders WHERE created_at >= ? GROUP BY source, status`, since30),
      paid_last_7d: (await one(`SELECT count(*) n FROM orders WHERE amount_pence > 0 AND created_at >= ?`, since7)).n,
      paid_all_time: (await one(`SELECT count(*) n FROM orders WHERE amount_pence > 0`)).n,
      needs_attention: await Promise.all((await q(`SELECT id, source, status, notes, updated_at, address FROM orders WHERE status = 'needs_attention' ORDER BY updated_at DESC LIMIT 15`))
        .map(async o => ({ id: o.id, source: o.source, status: o.status, notes: scrubOrder(o.notes, o), updated_at: o.updated_at,
          last_error: await lastWorkflowError(env, o) }))),
      stuck_over_3h: (await q(`SELECT id, source, status, updated_at FROM orders WHERE status IN ('new','researching','revising') AND updated_at < ?`,
        new Date(Date.now() - 3 * 3600e3).toISOString())),
    },
    problems_7d: (await q(`SELECT at, order_id, kind, detail FROM events WHERE at >= ? AND kind NOT LIKE 'stripe_redirects%' AND (kind LIKE '%error%' OR kind LIKE '%fail%' OR kind IN ('agent_warning','alert','escalated','bounce','email_skipped_duplicate','stripe_reconciled','voucher_pdf_failed','voucher_flow_error','voucher_redeem_error','voucher_emailed_by_cron')) ORDER BY id DESC LIMIT 40`, since7))
      .map(e => ({ at: e.at, order: e.order_id, kind: e.kind, detail: scrub(e.detail) })),
    qa_7d: (await q(`SELECT at, order_id, detail FROM events WHERE kind = 'qa' AND at >= ? ORDER BY id DESC LIMIT 20`, since7)).map(e => {
      let d = {}; try { d = JSON.parse(e.detail); } catch {}
      return { at: e.at, order: e.order_id, ok: d.qa?.ok, blocking: (d.qa?.blocking || []).map(x => scrub(x, 140)), broken_tiles: d.rendered?.images?.broken, blank_map: d.rendered?.blank?.max ?? null, blank_retry: d.rendered?.blank?.retry?.used || null };
    }),
    outreach: {
      prospects_by_status: await q(`SELECT status, count(*) n FROM prospects GROUP BY status`),
      days: (await q(`SELECT at, detail FROM events WHERE kind = 'outreach_day' ORDER BY id DESC LIMIT 10`)).map(e => ({ at: e.at, detail: scrub(e.detail, 300) })),
      emails_by_day: await q(`SELECT substr(at, 1, 10) day, sum(CASE WHEN ${FIRST_SQL} THEN 1 ELSE 0 END) first, sum(CASE WHEN ${FOLLOW_SQL} THEN 1 ELSE 0 END) follow_ups
        FROM events WHERE kind = 'email_sent' AND json_extract(detail, '$.to') NOT LIKE '%housealmanac.co.uk%' AND at >= ? GROUP BY day ORDER BY day`, new Date(Date.now() - 14 * 86400e3).toISOString().slice(0, 10)),
      zero_days: (await q(`SELECT detail FROM events WHERE kind = 'outreach_zero_day' AND at >= ? ORDER BY id DESC LIMIT 5`, since30)).map(e => scrub(e.detail, 200)),
      address_checks: (await q(`SELECT at, detail FROM events WHERE kind = 'prospects_rechecked' ORDER BY id DESC LIMIT 5`)).map(e => ({ at: e.at, detail: scrub(e.detail, 200) })),
      areas: { used: Number(await kvGet(env, 'outreach_area_idx') || 0), total: AREAS.length,
        last: (await q(`SELECT at, json_extract(detail, '$.found') found, json_extract(detail, '$.added') added, json_extract(detail, '$.rejected') rejected FROM events WHERE kind = 'prospects_found' ORDER BY id DESC LIMIT 8`)) },
      agent_replies_7d: await q(`SELECT json_extract(detail, '$.intent') intent, count(*) n FROM events WHERE kind = 'agent_mail' AND at >= ? GROUP BY intent`, since7),
      bounces_7d: (await one(`SELECT count(*) n FROM events WHERE kind = 'bounce' AND at >= ?`, since7)).n,
      emails_sent_7d: (await one(`SELECT count(*) n FROM events WHERE kind = 'email_sent' AND at >= ?`, since7)).n,
      samples: await samplesStatus(env),
      email_test: await emailTestResults(env).catch(() => null), // versions of the first email and their positive replies (variants.js)
    },
    inbox_7d: await q(`SELECT kind, count(*) n FROM events WHERE at >= ? AND (kind LIKE 'inbox%' OR kind IN ('general_mail','agent_mail','etsy_forward','owner_reply_sent')) GROUP BY kind`, since7),
    outbox: { sent: Number(await kvGet(env, 'outbox_sent_count') || 0),
      queue: await q(`SELECT kind, status, count(*) n FROM outbox_queue GROUP BY kind, status`).catch(() => []) },
    agents: (await q(`SELECT at, kind, detail FROM events WHERE kind IN ('agent_ops','agent_growth','agent_improve','agent_error','agent_md','agent_fd','agent_sales','agent_marketing','agent_website') ORDER BY id DESC LIMIT 6`))
      .map(e => { let d = {}; try { d = JSON.parse(e.detail); } catch {} return { at: e.at, agent: e.kind, note: scrub(d.final, 400), actions: (d.actions || []).map(a => a.tool) }; }),
    camp: await import('./camp.js').then(c => c.campSnapshot(env)).catch(e => ({ error: e.message })), // the agent training camp (no names of people: candidate names are fictional)
    company: await companySnapshot(env).catch(e => ({ error: e.message })), // the team: targets vs actuals, reports, open actions (scrubbed); R&D and browser jobs are owner rd/browser
    improvement: JSON.parse(await kvGet(env, 'improve_report') || 'null'), // weekly review (already scrubbed); the Monday code session works from it
    website: { views_7d: await q(`SELECT path, sum(n) n FROM page_views WHERE day >= ? GROUP BY path ORDER BY n DESC LIMIT 12`, since7.slice(0, 10)),
      buy_clicks_7d: await q(`SELECT day, page, target, n FROM site_clicks WHERE day >= ? AND NOT (${TEST_CLICK_SQL}) ORDER BY day DESC, n DESC LIMIT 40`, since7.slice(0, 10)),
        test_clicks_7d: await q(`SELECT day, page, target, n FROM site_clicks WHERE day >= ? AND (${TEST_CLICK_SQL}) ORDER BY day DESC LIMIT 10`, since7.slice(0, 10)) },
    vouchers: await q(`SELECT product, status, count(*) n FROM vouchers WHERE session_id NOT LIKE 'test-%' GROUP BY product, status`).catch(() => []),
    controls: { outreach_paused_by_agent: (await kvGet(env, 'agent_outreach_paused')) === 'true', outreach_per_day_override: await kvGet(env, 'agent_outreach_per_day') },
    google_ads: await adsSummary(env).catch(e => ({ error: e.message })),
    claude_usd: { promo: Number(await kvGet(env, 'claude_usd_promo') || 0).toFixed(2), paid: Number(await kvGet(env, 'claude_usd_paid') || 0).toFixed(2) },
  };
  const re = agencyNameRe(await q(`SELECT agency, status IN (${POSITIVE.map(() => '?').join(',')}) engaged FROM prospects WHERE agency IS NOT NULL`, ...POSITIVE));
  const safe = { ...redactDeep({ ...status, camp: null }, re), camp: status.camp };
  await kvSet(env, 'status_json', JSON.stringify(safe));
  return safe;
}

export async function cachedStatus(env) {
  const raw = await kvGet(env, 'status_json');
  return raw ? JSON.parse(raw) : buildStatus(env);
}
