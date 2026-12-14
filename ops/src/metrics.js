// Data for the owner's dashboard (claude.ai artifact, reading D1 live through the Cloudflare connector).
// - ledger: business/ledger.csv from the public GitHub repo, copied into D1 every 6 hours
// - etsy_listing_stats: daily views and favourites per active Etsy listing
// - page_views: cookieless page-view counts for housealmanac.co.uk (path and day only; no IP, no cookie, no id)
import { kvGet, kvSet, now } from './util.js';
import { etsyFetch } from './etsy.js';

const LEDGER_URL = 'https://raw.githubusercontent.com/reeceegan02-stack/housealmanac/main/business/ledger.csv';
const day = () => new Date().toISOString().slice(0, 10);

function parseCsv(text) {
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cell); cell = ''; if (row.some(x => x !== '')) rows.push(row); row = []; }
    else cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); if (row.some(x => x !== '')) rows.push(row); }
  return rows;
}

export async function syncLedger(env, force = false) {
  const last = await kvGet(env, 'ledger_synced_at');
  if (!force && last && Date.now() - Date.parse(last) < 6 * 3600e3) return { skipped: 'fresh' };
  const r = await fetch(LEDGER_URL + '?t=' + Date.now(), { headers: { 'user-agent': 'housealmanac-ops' } });
  if (!r.ok) throw new Error('ledger fetch ' + r.status);
  const [head, ...rows] = parseCsv(await r.text());
  if (!head || head[0] !== 'date') throw new Error('ledger: unexpected header');
  const stmts = [env.DB.prepare('DELETE FROM ledger')];
  rows.forEach((x, i) => stmts.push(env.DB.prepare('INSERT INTO ledger (line, date, type, supplier, description, amount_gbp, notes) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .bind(i + 1, x[0] || null, x[1] || null, x[2] || null, x[3] || null, Number.parseFloat(x[4]) || 0, x[5] || null)));
  await env.DB.batch(stmts);
  await kvSet(env, 'ledger_synced_at', now());
  return { rows: rows.length };
}

export async function etsyListingStats(env) {
  if (!env.ETSY_KEYSTRING || !(await kvGet(env, 'etsy_tokens'))) return { skipped: 'not connected' };
  if ((await kvGet(env, 'etsy_stats_day')) === day()) return { skipped: 'done today' };
  const shopId = await kvGet(env, 'etsy_shop_id');
  const d = await etsyFetch(env, `/shops/${shopId}/listings/active?limit=100`);
  const stmts = (d.results || []).map(l => env.DB.prepare(`INSERT INTO etsy_listing_stats (day, listing_id, title, views, favourites, price)
      VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(day, listing_id) DO UPDATE SET views = excluded.views, favourites = excluded.favourites, title = excluded.title, price = excluded.price`)
    .bind(day(), String(l.listing_id), String(l.title || '').slice(0, 140), l.views ?? null, l.num_favorers ?? null,
      l.price ? l.price.amount / (l.price.divisor || 100) : null));
  if (stmts.length) await env.DB.batch(stmts);
  await kvSet(env, 'etsy_stats_day', day());
  return { listings: stmts.length };
}

const BOT = /bot|crawl|spider|slurp|preview|headless|lighthouse|monitor|curl|wget|python|node-fetch|playwright/i;
export async function recordHit(req, env) {
  const cors = { 'access-control-allow-origin': 'https://housealmanac.co.uk' };
  if (req.method !== 'POST') return new Response(null, { status: 204, headers: cors });
  const origin = req.headers.get('origin') || '';
  if (!/^https:\/\/(www\.)?housealmanac\.co\.uk$/.test(origin) || BOT.test(req.headers.get('user-agent') || '')) return new Response(null, { status: 204, headers: cors });
  const body = (await req.text()).slice(0, 160);
  // A buy-button click (site/ads.js): "click:<page>><target>", counted per day, page and target (no visitor data).
  if (body.startsWith('click:')) {
    const [pg, tg] = body.slice(6).split('>');
    const page = (/^\/[a-z0-9\/._-]*$/i.test(pg || '') ? pg.replace(/\.html$/, '').replace(/\/index$/, '/') : '/other').slice(0, 60) || '/';
    const target = /^[a-z0-9-]{1,40}$/.test(tg || '') ? tg : 'other';
    await env.DB.prepare(`INSERT INTO site_clicks (day, page, target, n) VALUES (?, ?, ?, 1) ON CONFLICT(day, page, target) DO UPDATE SET n = n + 1`).bind(day(), page, target).run();
    return new Response(null, { status: 204, headers: cors });
  }
  let path = body.slice(0, 120).split(/[?#]/)[0] || '/';
  if (!/^\/[a-z0-9\/._-]*$/i.test(path)) path = '/other';
  path = path.replace(/\.html$/, '').replace(/\/index$/, '/') || '/';
  await env.DB.prepare(`INSERT INTO page_views (day, path, n) VALUES (?, ?, 1) ON CONFLICT(day, path) DO UPDATE SET n = n + 1`).bind(day(), path).run();
  return new Response(null, { status: 204, headers: cors });
}
