// Reece's private dashboard (3 Dec 2026): GET /dashboard is a static page; GET /dashboard/data returns live figures from D1.
// Access: a secret link https://housealmanac-ops.reeceegan02.workers.dev/dashboard#k=<key>. The key is derived from ADMIN_KEY
// (HMAC, so rotating ADMIN_KEY revokes the link), travels in the URL fragment (never sent to a server or logged), and the page
// keeps it in that browser's localStorage and sends it as a header. The data is read-only and never cached.
import { DASH_HTML } from './dashboard-html.js';
import { kvGet } from './util.js';

export async function dashKey(env) {
  if (!env.ADMIN_KEY) return null;
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(env.ADMIN_KEY), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', k, new TextEncoder().encode('house-almanac-dashboard-v1')));
  return [...sig].slice(0, 16).map(b => b.toString(16).padStart(2, '0')).join('');
}

function same(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  let x = 0; for (let i = 0; i < a.length; i++) x |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return x === 0;
}

const HEAD = { 'cache-control': 'no-store', 'x-robots-tag': 'noindex, nofollow', 'referrer-policy': 'no-referrer' };

export function dashboardPage() {
  return new Response(DASH_HTML, { headers: { ...HEAD, 'content-type': 'text/html; charset=utf-8',
    'content-security-policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'" } });
}

const OUT = `json_extract(detail, '$.to') NOT LIKE '%housealmanac.co.uk%'`;
const FIRST = `(json_extract(detail, '$.subject') LIKE 'The history of %' OR json_extract(detail, '$.subject') LIKE 'A completion gift%')`;
const FOLLOW = `(json_extract(detail, '$.subject') LIKE 'Re: The history of %' OR json_extract(detail, '$.subject') LIKE 'Re: A completion gift%')`;
const PAID = `source NOT IN ('agent-preview', 'test', 'agent-sample') AND status NOT IN ('cancelled', 'refunded') AND coalesce(amount_pence, 0) > 0`;
const isoAgo = (days) => new Date(Date.now() - days * 86400e3).toISOString();

export async function dashboardData(req, env) {
  const want = await dashKey(env);
  if (!same(req.headers.get('x-dash-key') || '', want || '')) return new Response(JSON.stringify({ error: 'locked' }), { status: 403, headers: { ...HEAD, 'content-type': 'application/json' } });
  const all = async (sql, ...b) => (await env.DB.prepare(sql).bind(...b).all()).results;
  const one = async (sql, ...b) => (await env.DB.prepare(sql).bind(...b).first()) || {};

  const [kpis, emails_daily, funnel, views_daily, top_pages, etsy, ledger, spend_by_supplier, agencies, orders, replies] = await Promise.all([
    one(`SELECT
      (SELECT round(coalesce(sum(amount_pence), 0) / 100.0, 2) FROM orders WHERE ${PAID}) AS revenue_gbp,
      (SELECT count(*) FROM orders WHERE ${PAID}) AS paid_orders,
      (SELECT round(coalesce(sum(amount_gbp), 0), 2) FROM ledger WHERE type = 'cost') AS spent_gbp,
      (SELECT count(*) FROM prospects WHERE status NOT IN ('new', 'unverified')) AS agencies_emailed,
      (SELECT count(*) FROM prospects WHERE status IN ('interested', 'replied', 'sample_in_progress', 'customer')) AS agencies_engaged,
      (SELECT count(*) FROM prospects WHERE status = 'customer') AS paying_agencies,
      (SELECT count(*) FROM orders WHERE source = 'agent-sample') AS samples_sent,
      (SELECT count(*) FROM events WHERE kind = 'email_sent' AND ${OUT}) AS emails_sent,
      (SELECT count(*) FROM events WHERE kind = 'email_sent' AND ${OUT} AND at >= ?) AS emails_7d,
      (SELECT count(*) FROM orders WHERE source = 'agent-preview' AND status = 'proof_sent') AS office_prints`, isoAgo(7)),
    all(`SELECT substr(at, 1, 10) AS day, sum(CASE WHEN ${FIRST} THEN 1 ELSE 0 END) AS first_emails,
      sum(CASE WHEN ${FOLLOW} THEN 1 ELSE 0 END) AS follow_ups, count(*) AS total
      FROM events WHERE kind = 'email_sent' AND ${OUT} AND at >= ? GROUP BY day ORDER BY day`, isoAgo(45)),
    all(`SELECT status, count(*) AS agencies FROM prospects GROUP BY status ORDER BY agencies DESC`),
    all(`SELECT day, sum(n) AS views FROM page_views GROUP BY day ORDER BY day`),
    all(`SELECT path, sum(n) AS views FROM page_views GROUP BY path ORDER BY views DESC LIMIT 8`),
    all(`SELECT listing_id, title, views, favourites, price, day FROM etsy_listing_stats WHERE day = (SELECT max(day) FROM etsy_listing_stats) ORDER BY views DESC`),
    all(`SELECT line, date, type, supplier, description, amount_gbp FROM ledger ORDER BY date DESC, line DESC`),
    all(`SELECT supplier, round(sum(amount_gbp), 2) AS spent FROM ledger WHERE type = 'cost' GROUP BY supplier ORDER BY spent DESC`),
    all(`SELECT email, coalesce(nullif(agency, ''), company, email) AS agency, area, status, substr(last_contact, 1, 10) AS last_contact
      FROM prospects WHERE status NOT IN ('new', 'unverified') ORDER BY last_contact DESC LIMIT 2000`),
    all(`SELECT id, substr(created_at, 1, 10) AS day, source, product, round(coalesce(amount_pence, 0) / 100.0, 2) AS amount_gbp, status
      FROM orders WHERE source NOT IN ('agent-preview', 'test') ORDER BY created_at DESC LIMIT 50`),
    all(`SELECT substr(at, 1, 10) AS day, json_extract(detail, '$.agency') AS agency, json_extract(detail, '$.intent') AS intent
      FROM events WHERE kind = 'agent_mail' ORDER BY id DESC LIMIT 30`),
  ]);

  // Google Ads: the hourly report the Ads account posts (per day, per campaign).
  let ads_daily = [], ads_totals = null, ads_at = null;
  try {
    const r = JSON.parse(await kvGet(env, 'ads_report') || 'null');
    if (r) {
      ads_at = r.at;
      const by = new Map();
      for (const d of r.days || []) {
        const x = by.get(d.date) || { day: d.date, spend: 0, impressions: 0, clicks: 0, sales: 0 };
        x.spend += +d.cost || 0; x.impressions += +d.impressions || 0; x.clicks += +d.clicks || 0; x.sales += +d.conversions || 0;
        by.set(d.date, x);
      }
      ads_daily = [...by.values()].sort((a, b) => a.day.localeCompare(b.day)).map(x => ({ ...x, spend: Math.round(x.spend * 100) / 100 }));
      ads_totals = ads_daily.reduce((t, x) => ({ spend: Math.round((t.spend + x.spend) * 100) / 100, impressions: t.impressions + x.impressions, clicks: t.clicks + x.clicks, sales: t.sales + x.sales }),
        { spend: 0, impressions: 0, clicks: 0, sales: 0 });
    }
  } catch { /* no report yet */ }

  return new Response(JSON.stringify({
    at: new Date().toISOString(), budget_gbp: 2000, ads_cap_gbp: 280, ads_report_at: ads_at,
    ledger_synced_at: await kvGet(env, 'ledger_synced_at'),
    kpis, emails_daily, funnel, ads_daily, ads_totals, views_daily, top_pages, etsy, ledger, spend_by_supplier, agencies, orders,
    replies,
  }), { headers: { ...HEAD, 'content-type': 'application/json' } });
}
