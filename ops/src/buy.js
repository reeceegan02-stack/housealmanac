// Order form checkout (3 Dec 2026): housealmanac.co.uk/order posts the customer's choices here, we create a Stripe
// Checkout Session that carries every detail in its metadata, and the webhook turns the paid session into an order.
// Nothing is stored until payment: an abandoned checkout leaves no personal data with us.
import { json, kvGet, kvSet, BRAND, logEvent } from './util.js';
import { stripePost } from './stripe.js';
import { coverageProblem } from './geo.js';
import { FORMATS, EDITIONS, FRAME_COLOURS } from './products.js';

const PC_ANY = /\b([A-Z]{1,2}\d[A-Z\d]?)\s*(\d[A-Z]{2})\b/i;
const NOT_EW = /^(AB|DD|DG|EH|FK|G|HS|IV|KA|KW|KY|ML|PA|PH|TD|ZE|BT|GY|JE|IM)\d/i; // Scotland, Northern Ireland, Channel Islands, Isle of Man
const STYLES = ['heritage', 'modern', 'midnight', 'sage'];
const YEAR = /^(1[89]\d\d|20\d\d)$/;

function corsFor(req) {
  const origin = req.headers.get('origin') || '';
  return {
    'access-control-allow-origin': /^https:\/\/(www\.)?housealmanac\.co\.uk$/.test(origin) ? origin : BRAND.site,
    'access-control-allow-methods': 'GET, POST, OPTIONS', 'access-control-allow-headers': 'content-type', vary: 'origin',
  };
}

// What the order form shows: only formats and editions that are switched on.
export function catalogue(req) {
  const r = json({
    formats: Object.fromEntries(Object.entries(FORMATS).filter(([, f]) => f.live).map(([k, f]) => [k, { label: f.label, short: f.short, pence: f.pence, framed: f.framed, physical: f.physical }])),
    editions: Object.fromEntries(Object.entries(EDITIONS).filter(([, e]) => e.live).map(([k, e]) => [k, { name: e.name, line: e.line }])),
  });
  for (const [k, v] of Object.entries(corsFor(req))) r.headers.set(k, v);
  r.headers.set('cache-control', 'public, max-age=300');
  return r;
}

// Validate the form. Returns { error, field } or { order } where order holds clean values.
export function validateForm(b) {
  const t = (k, n = 160) => String(b[k] ?? '').replace(/[\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
  const edition = t('edition', 20) || 'classic', format = t('format', 20) || 'framed';
  if (!EDITIONS[edition]?.live) return { error: 'Please choose a print.', field: 'edition' };
  const f = FORMATS[format];
  if (!f?.live) return { error: 'Please choose a format.', field: 'format' };
  const style = STYLES.includes(t('style', 20).toLowerCase()) ? t('style', 20).toLowerCase() : 'heritage';
  const frame = f.framed && FRAME_COLOURS.includes(t('frame', 12).toLowerCase()) ? t('frame', 12).toLowerCase() : (f.framed ? 'black' : '');
  // The message keeps its line breaks (max 3 lines).
  const message = String(b.message ?? '').replace(/\r/g, '').split('\n').map(l => l.replace(/\s+/g, ' ').trim()).filter(Boolean).slice(0, 3).join('\n').slice(0, 160);
  const out = { edition, format, style, frame, message };

  const home = (key = 'address') => {
    const address = t(key, 200);
    if (address.length < 8) return { error: 'Please give the house number, street and postcode.', field: key };
    const pc = address.match(PC_ANY);
    if (!pc) return { error: 'Please add the postcode, so we find the right street.', field: key };
    if (NOT_EW.test(pc[1])) return { error: 'Sorry, at the moment we can only make prints for homes in England and Wales.', field: key };
    return { address };
  };

  if (edition === 'ourstory') {
    out.names = t('names', 40);
    if (!out.names) return { error: 'Please add the names for the title, e.g. "Sam & Alex".', field: 'names' };
    const places = [];
    for (const i of [1, 2, 3]) {
      const label = t(`p${i}_label`, 40), address = t(`p${i}_address`, 200), year = t(`p${i}_year`, 12);
      if (!address && !label) continue;
      if (!label) return { error: `Please say what place ${i} is to you, e.g. "Where we met".`, field: `p${i}_label` };
      if (address.length < 8) return { error: `Please give the venue or street and the town (or a postcode) for "${label}".`, field: `p${i}_address` };
      const pc = address.match(PC_ANY);
      if ((pc && NOT_EW.test(pc[1])) || coverageProblem(address)) return { error: `Sorry, "${label}" is outside England and Wales, which is all our historic maps cover at the moment.`, field: `p${i}_address` };
      places.push({ label, address, year });
    }
    if (places.length < 3) return { error: 'Please fill in all three places.', field: `p${places.length + 1}_address` };
    out.places = places;
    out.address = places.map(p => p.address).join(' / ').slice(0, 480);
  } else {
    const h = home();
    if (h.error) return h;
    out.address = h.address;
    if (edition === 'childhood') {
      out.names = t('names', 60);
      out.from_year = t('from_year', 4); out.to_year = t('to_year', 4);
      if (out.from_year && !YEAR.test(out.from_year)) return { error: 'Please give the first year as four digits, e.g. 1978.', field: 'from_year' };
      if (out.to_year && !YEAR.test(out.to_year)) return { error: 'Please give the last year as four digits, e.g. 1996 (or leave it empty).', field: 'to_year' };
      if (out.from_year && out.to_year && +out.to_year < +out.from_year) return { error: 'The last year is before the first year.', field: 'to_year' };
    } else if (edition === 'classic') {
      out.move_in = t('move_in', 4);
      if (out.move_in && !YEAR.test(out.move_in)) return { error: 'Please give the move-in year as four digits, e.g. 2025 (or leave it empty).', field: 'move_in' };
    }
  }
  return { order: out };
}

export async function buy(req, env) {
  const cors = corsFor(req);
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  const out = (status, body) => { const r = json(body, status); for (const [k, v] of Object.entries(cors)) r.headers.set(k, v); return r; };
  if (req.method !== 'POST') return out(405, { ok: false, error: 'Use POST.' });
  let b = {};
  try { b = await req.json(); } catch { return out(400, { ok: false, error: 'Sorry, something went wrong reading the form. Please try again.' }); }

  // Light throttle: 30 checkouts an hour from one address is far more than any real customer needs.
  const ip = req.headers.get('cf-connecting-ip') || 'unknown';
  const rlKey = `buy_${ip}_${new Date().toISOString().slice(0, 13)}`;
  const n = Number(await kvGet(env, rlKey) || 0);
  if (n >= 30) return out(429, { ok: false, error: 'Too many attempts. Please try again in an hour, or email hello@housealmanac.co.uk.' });

  const v = validateForm(b);
  if (v.error) return out(400, { ok: false, error: v.error, field: v.field });
  const o = v.order, f = FORMATS[o.format], ed = EDITIONS[o.edition];
  await kvSet(env, rlKey, String(n + 1));

  const md = { ha_form: '1', edition: o.edition, format: o.format, style: o.style, frame: o.frame, address: o.address, message: o.message,
    names: o.names || '', from_year: o.from_year || '', to_year: o.to_year || '', move_in: o.move_in || '' };
  (o.places || []).forEach((p, i) => { md[`p${i + 1}_label`] = p.label; md[`p${i + 1}_address`] = p.address; md[`p${i + 1}_year`] = p.year; });
  const params = {
    mode: 'payment', 'line_items[0][quantity]': '1', 'line_items[0][price_data][currency]': 'gbp',
    'line_items[0][price_data][unit_amount]': String(f.pence),
    'line_items[0][price_data][product_data][name]': `House Almanac ${ed.name} print · ${f.short}`,
    'line_items[0][price_data][product_data][description]': (o.edition === 'ourstory' ? `${o.names}: ${o.places.map(p => p.label).join(', ')}` : o.address).slice(0, 200),
    success_url: `${BRAND.site}/received?f=${f.physical ? 'print' : 'digital'}`, cancel_url: `${BRAND.site}/order?e=${o.edition}`,
    allow_promotion_codes: 'false',
  };
  for (const [k, val] of Object.entries(md)) if (val) params[`metadata[${k}]`] = String(val).slice(0, 490);
  if (f.physical) params['shipping_address_collection[allowed_countries][0]'] = 'GB';
  const gclid = String(b.gclid || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 180);
  if (gclid.length >= 10) params.client_reference_id = 'g-' + gclid; // Google Ads click id, only sent by visitors who accepted cookies
  try {
    const sess = await stripePost(env, '/checkout/sessions', params);
    await logEvent(env, null, 'buy_checkout', { edition: o.edition, format: o.format, pence: f.pence });
    return out(200, { ok: true, url: sess.url });
  } catch (e) {
    await logEvent(env, null, 'buy_checkout_error', { error: String(e.message).replace(/[rs]k_\w+/g, '[key]').slice(0, 300) });
    return out(502, { ok: false, error: 'Sorry, we couldn\'t start the payment just now. Please try again in a minute, or email hello@housealmanac.co.uk.' });
  }
}

// A paid Checkout Session created by buy() → our order fields.
export const isFormSession = (s) => s?.metadata?.ha_form === '1';
export function formSessionToOrder(s) {
  const md = s.metadata || {};
  const f = FORMATS[md.format] ? md.format : 'framed';
  const edition = EDITIONS[md.edition] ? md.edition : 'classic';
  const sd = s.collected_information?.shipping_details || s.shipping_details || {};
  const addr = sd.address || s.customer_details?.address || {};
  const ship = { name: sd.name || s.customer_details?.name, line1: addr.line1, line2: addr.line2, city: addr.city, county: addr.state, postcode: addr.postal_code, country: addr.country };
  if (FORMATS[f].framed && md.frame) ship.frame_colour = md.frame;
  const extra = {};
  if (md.names) extra.names = md.names;
  if (md.from_year) extra.from_year = md.from_year;
  if (md.to_year) extra.to_year = md.to_year;
  const places = [1, 2, 3].map(i => ({ label: md[`p${i}_label`] || '', address: md[`p${i}_address`] || '', year: md[`p${i}_year`] || '' })).filter(p => p.address);
  if (places.length) extra.places = places;
  return {
    external_ref: s.id, email: s.customer_details?.email, name: s.customer_details?.name || ship.name,
    product: f, edition, amount_pence: s.amount_total || 0,
    address: md.address || '', message: md.message || '', move_in: md.move_in || '', style: md.style || 'heritage',
    ship_json: JSON.stringify(ship), extra_json: Object.keys(extra).length ? JSON.stringify(extra) : null,
  };
}
