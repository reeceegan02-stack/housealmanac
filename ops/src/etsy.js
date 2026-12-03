// Etsy Open API v3: OAuth (PKCE), new paid receipts -> orders, tracking back to Etsy.
import { kvGet, kvSet, randomKey, logEvent, now } from './util.js';
import { createOrder } from './orders.js';
import { formatFromText, frameColourFromText, editionFromText, FORMATS } from './products.js';
import { claude, MODELS, parseJson } from './claude.js';

const API = 'https://openapi.etsy.com/v3/application';
const SCOPES = 'transactions_r transactions_w shops_r listings_r';

function apiKeyHeader(env) {
  return env.ETSY_SHARED_SECRET ? `${env.ETSY_KEYSTRING}:${env.ETSY_SHARED_SECRET}` : env.ETSY_KEYSTRING;
}
const redirectUri = (env) => `${env.PUBLIC_BASE}/etsy/callback`;

async function sha256b64url(s) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return btoa(String.fromCharCode(...new Uint8Array(d))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function etsyConnect(env) {
  if (!env.ETSY_KEYSTRING) return new Response('Etsy app key not set yet (ETSY_KEYSTRING).', { status: 400 });
  const verifier = randomKey(32), state = randomKey(12);
  await kvSet(env, 'etsy_pkce_' + state, verifier);
  const u = new URL('https://www.etsy.com/oauth/connect');
  u.search = new URLSearchParams({
    response_type: 'code', redirect_uri: redirectUri(env), scope: SCOPES, client_id: env.ETSY_KEYSTRING,
    state, code_challenge: await sha256b64url(verifier), code_challenge_method: 'S256',
  }).toString();
  return Response.redirect(u.toString(), 302);
}

export async function etsyCallback(env, url) {
  const state = url.searchParams.get('state'), code = url.searchParams.get('code');
  const verifier = state && await kvGet(env, 'etsy_pkce_' + state);
  if (!code || !verifier) return new Response('Invalid or expired Etsy sign-in. Try the connect link again.', { status: 400 });
  const tok = await tokenRequest(env, { grant_type: 'authorization_code', client_id: env.ETSY_KEYSTRING, redirect_uri: redirectUri(env), code, code_verifier: verifier });
  const userId = tok.access_token.split('.')[0];
  const shops = await etsyFetch(env, `/users/${userId}/shops`, {}, tok.access_token);
  const shop = shops.shop_id ? shops : (shops.results || [])[0];
  if (!shop || String(shop.shop_name).toLowerCase() !== String(env.ETSY_SHOP_NAME || 'HouseAlmanac').toLowerCase()) {
    return new Response('This Etsy account does not own the House Almanac shop.', { status: 403 });
  }
  await saveTokens(env, tok);
  await kvSet(env, 'etsy_shop_id', String(shop.shop_id));
  await logEvent(env, null, 'etsy_connected', { shop: shop.shop_name, shop_id: shop.shop_id });
  return new Response(`<p style="font:16px sans-serif">Etsy shop <b>${shop.shop_name}</b> is connected to House Almanac. You can close this tab.</p>`, { headers: { 'content-type': 'text/html' } });
}

async function tokenRequest(env, form) {
  const r = await fetch('https://api.etsy.com/v3/public/oauth/token', {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(form).toString(),
  });
  if (!r.ok) throw new Error('Etsy token error ' + r.status + ' ' + (await r.text()).slice(0, 300));
  return r.json();
}

async function saveTokens(env, tok) {
  await kvSet(env, 'etsy_tokens', JSON.stringify({ access: tok.access_token, refresh: tok.refresh_token, exp: Date.now() + (tok.expires_in - 120) * 1000 }));
}

async function accessToken(env) {
  const raw = await kvGet(env, 'etsy_tokens');
  if (!raw) return null;
  const t = JSON.parse(raw);
  if (Date.now() < t.exp) return t.access;
  const tok = await tokenRequest(env, { grant_type: 'refresh_token', client_id: env.ETSY_KEYSTRING, refresh_token: t.refresh });
  await saveTokens(env, tok);
  return tok.access_token;
}

export async function etsyFetch(env, path, init = {}, token) {
  const tk = token || await accessToken(env);
  const r = await fetch(API + path, { ...init, headers: { 'x-api-key': apiKeyHeader(env), authorization: `Bearer ${tk}`, 'content-type': 'application/json', ...(init.headers || {}) } });
  const text = await r.text();
  if (!r.ok) throw new Error(`Etsy ${path} ${r.status}: ${text.slice(0, 400)}`);
  return text ? JSON.parse(text) : {};
}

// Pull new paid, unshipped receipts and turn them into orders.
export async function pollEtsy(env) {
  if (!env.ETSY_KEYSTRING || !(await kvGet(env, 'etsy_tokens'))) return { skipped: 'not connected' };
  const shopId = await kvGet(env, 'etsy_shop_id');
  const d = await etsyFetch(env, `/shops/${shopId}/receipts?was_paid=true&was_shipped=false&limit=25`);
  let created = 0;
  for (const rc of d.results || []) {
    const ref = 'etsy-' + rc.receipt_id;
    const exists = await env.DB.prepare('SELECT id FROM orders WHERE external_ref = ?').bind(ref).first();
    if (exists) continue;
    const tx = (rc.transactions || [])[0] || {};
    const vars = (tx.variations || []).map(v => ({ name: (v.formatted_name || '').toLowerCase(), value: v.formatted_value || '' }));
    const pick = (re) => vars.find(v => re.test(v.name))?.value || '';
    const personal = vars.filter(v => /personal/.test(v.name)).map(v => v.value).join('\n');
    const framing = pick(/framing|format/) || (tx.title || '');
    const address = pick(/address|postcode/) || matchLine(personal, /address|postcode/) || [rc.first_line, rc.second_line, rc.city, rc.zip].filter(Boolean).join(', ');
    const message = pick(/message/) || matchLine(personal, /message/) || '';
    const style = pick(/style/) || matchLine(personal, /style/) || 'heritage';
    // Edition comes from the listing's SKU (HA-GREWUP, HA-THENNOW, HA-OURSTORY; anything else is the classic print).
    const edition = /^HA-/i.test(tx.sku || '') ? editionFromText(tx.sku) : 'classic';
    const product = tx.is_digital ? 'digital' : formatFromText(framing);
    const shipTo = { name: rc.name, line1: rc.first_line, line2: rc.second_line, city: rc.city, county: rc.state, postcode: rc.zip, country: rc.country_iso, etsy_receipt: rc.receipt_id };
    if (FORMATS[product]?.framed) shipTo.frame_colour = frameColourFromText(framing);
    let fields = { address, message, move_in: (message.match(/\b(19|20)\d{2}\b/) || [''])[0], extra_json: null };
    if (edition === 'childhood' || edition === 'ourstory') {
      // These listings ask for more than an address, in one free-text box: read it into fields.
      try { fields = await parsePersonalisation(env, edition, personal || vars.map(v => `${v.name}: ${v.value}`).join('\n'), fields); }
      catch (e) { await logEvent(env, null, 'etsy_personalisation_error', { receipt: rc.receipt_id, error: String(e.message).slice(0, 200) }); }
    }
    await createOrder(env, {
      source: 'etsy', external_ref: ref, email: rc.buyer_email || null, name: rc.name,
      product, edition,
      amount_pence: Math.round((rc.grandtotal?.amount || 0) * 100 / (rc.grandtotal?.divisor || 100)),
      address: fields.address, message: fields.message, move_in: fields.move_in, extra_json: fields.extra_json, style: fields.style_hint || style,
      ship_json: JSON.stringify(shipTo),
    });
    created++;
  }
  return { created };
}

// Turn the buyer's free-text personalisation into order fields for the Where You Grew Up and Our Story listings.
async function parsePersonalisation(env, edition, text, fallback) {
  const want = edition === 'ourstory'
    ? `{"names": "the names for the title, e.g. Sam & Alex", "places": [{"label": "what the place is to them, e.g. Where we met", "address": "venue or street and town/postcode, exactly as given", "year": "year or date if given, else empty"}], "message": "their message for the print, else empty", "style": "heritage|modern|midnight|sage if they chose one, else empty"}`
    : `{"address": "house number, street and postcode of the home, exactly as given", "names": "who grew up there, if given", "from_year": "first year the family lived there (4 digits) or empty", "to_year": "last year (4 digits) or empty", "message": "their message for the print, else empty", "style": "heritage|modern|midnight|sage if they chose one, else empty"}`;
  const { text: reply } = await claude(env, { model: MODELS.fast, maxTokens: 700, messages: [{ role: 'user', content: `An Etsy buyer filled in the personalisation box for a personalised map print. Copy what they wrote into this JSON shape. Do not add, guess or correct anything; use empty strings for anything they did not give. JSON only.\n\nShape: ${want}\n\nWhat they wrote:\n"""${String(text).slice(0, 1500)}"""` }] });
  const d = await parseJson(env, reply);
  const s = (v, n = 200) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
  if (edition === 'ourstory') {
    const places = (Array.isArray(d.places) ? d.places : []).map(p => ({ label: s(p.label, 40), address: s(p.address), year: s(p.year, 12) })).filter(p => p.address).slice(0, 3);
    return { address: places.map(p => p.address).join(' / ').slice(0, 480) || fallback.address, message: s(d.message, 160) || fallback.message, move_in: '',
      extra_json: JSON.stringify({ names: s(d.names, 40), places }), ...(s(d.style, 12) ? { style_hint: s(d.style, 12) } : {}) };
  }
  return { address: s(d.address) || fallback.address, message: s(d.message, 160) || fallback.message, move_in: '',
    extra_json: JSON.stringify({ names: s(d.names, 60), from_year: s(d.from_year, 4), to_year: s(d.to_year, 4) }) };
}

function matchLine(text, re) {
  const line = String(text).split('\n').find(l => re.test(l.toLowerCase()));
  return line ? line.replace(/^[^:]*:\s*/, '') : '';
}

export async function etsyMarkShipped(env, order, tracking) {
  const ship = JSON.parse(order.ship_json || '{}');
  if (!ship.etsy_receipt) return;
  const shopId = await kvGet(env, 'etsy_shop_id');
  await etsyFetch(env, `/shops/${shopId}/receipts/${ship.etsy_receipt}/tracking`, {
    method: 'POST',
    body: JSON.stringify({ tracking_code: tracking.number || '', carrier_name: tracking.carrier || 'other', send_bcc: false }),
  });
  await logEvent(env, order.id, 'etsy_marked_shipped', tracking);
}

// While the app is pending Etsy's review: ping the API each cron run and, the first time the key
// works, email hello@ the two remaining steps (callback URL + one-click connect).
export async function etsyApprovalWatch(env) {
  if (!env.ETSY_KEYSTRING || await kvGet(env, 'etsy_tokens') || await kvGet(env, 'etsy_approved_notified')) return { skipped: true };
  const r = await fetch(`${API}/openapi-ping`, { headers: { 'x-api-key': apiKeyHeader(env) }, signal: AbortSignal.timeout(15000) });
  if (!r.ok) return { pending: r.status };
  await kvSet(env, 'etsy_approved_notified', now());
  const { sendMail } = await import('./mail.js');
  const { BRAND } = await import('./util.js');
  await sendMail(env, {
    to: BRAND.from, bcc: false, subject: 'ACTION NEEDED (2 minutes): Etsy approved the House Almanac app',
    text: `Etsy has approved the API key, so Etsy orders can now print automatically. Two quick steps:

1. etsy.com/developers → house-almanac-orders → edit → add this Callback URL and save:
   ${redirectUri(env)}

2. Open this link while signed in to Etsy and click "Allow access":
   ${env.PUBLIC_BASE}/etsy/connect

Or just tell Claude "Etsy is approved" and it will do step 1 for you.`,
  });
  await logEvent(env, null, 'etsy_key_active', {});
  return { notified: true };
}
