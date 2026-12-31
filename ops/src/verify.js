// Checking an agency's email address on its own website before it may be emailed (PECR: only addresses they publish themselves).
// 17 Dec 2026: about 150 of 540 agencies sat "unverified" because the check only read six fixed pages as plain text. It missed
// addresses written as HTML entities or behind Cloudflare's email protection (both shown normally to visitors), and contact pages
// with other names. It now reads those too, follows the site's own contact links, and can fall back to the general office
// address the site publishes when the one the search found isn't there. No imports: tested without the worker (test/outreach.test.mjs).

const EMAIL_RE = /[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+/g;
// General office mailboxes only: never swap to a named person's address.
const GENERAL = /^(info|sales|hello|enquiries|enquiry|contact|contactus|office|mail|property|homes|branch|team)$/;
// 31 Dec 2026 (action #126): 41% of checks came back 'unreachable' (49 of 120 in a week), mostly sites that refuse unknown bots or
// time out once. The check now asks like an ordinary browser and tries a page that fails (timeout, 403, 429, 5xx) a second time
// after a short pause; 'unreachable' carries the reason (timeout, http 403, fetch failed) so a block is never read as absence.
const HEADERS = { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8', 'accept-language': 'en-GB,en;q=0.9' };
const RETRY_STATUS = new Set([403, 408, 425, 429, 500, 502, 503, 504, 520, 521, 522, 523, 524]);
const failWhy = (e) => /timeout|abort/i.test(`${e?.name} ${e?.message}`) ? 'timeout' : 'fetch failed';

export const LEGAL_FORM = /\b(ltd|limited|llp)\b/i;
export const hasLegalForm = (p) => LEGAL_FORM.test(String(p?.company || ''));

// Cloudflare email protection: hex, the first byte is the key the rest is XORed with.
export function decodeCfEmail(hex) {
  if (!/^(?:[0-9a-f]{2}){4,100}$/i.test(hex || '')) return '';
  const b = hex.match(/../g).map(h => parseInt(h, 16));
  return b.slice(1).map(c => String.fromCharCode(c ^ b[0])).join('').toLowerCase();
}

// published: addresses anyone can read in the page source; shown: those plus the protected ones the page shows its visitors.
export function emailsOn(html) {
  const raw = String(html || '');
  const text = raw.replace(/&#x([0-9a-f]{1,6});/gi, (_, h) => safeChar(parseInt(h, 16))).replace(/&#(\d{1,7});/g, (_, d) => safeChar(Number(d)))
    .replace(/%40/g, '@').replace(/\s*[\[(]\s*at\s*[\])]\s*/gi, '@').toLowerCase();
  const published = new Set((text.match(EMAIL_RE) || []).map(e => e.replace(/^\.+|\.+$/g, '')));
  const shown = new Set(published);
  for (const m of raw.matchAll(/(?:data-cfemail="|email-protection#)([0-9a-f]+)/gi)) { const e = decodeCfEmail(m[1]).split('?')[0]; if (e.includes('@')) shown.add(e); }
  return { published, shown };
}
const safeChar = (n) => { try { return String.fromCodePoint(n); } catch { return ''; } };

// The site's own contact and about pages, whatever they are called.
export function contactLinks(html, base) {
  const out = [];
  for (const m of String(html || '').matchAll(/<a\b[^>]*href\s*=\s*["']([^"'#]+)["']/gi)) {
    if (!/contact|branch|office|about|find-us|get-in-touch/i.test(m[1])) continue;
    let u; try { u = new URL(m[1].replace(/&amp;/g, '&'), base); } catch { continue; }
    if (!/^https?:$/.test(u.protocol) || u.hostname.replace(/^www\./, '') !== new URL(base).hostname.replace(/^www\./, '')) continue;
    if (/\.(pdf|jpe?g|png|docx?)$/i.test(u.pathname)) continue;
    u.hash = ''; if (!out.includes(u.href)) out.push(u.href);
  }
  return out.sort((a, b) => /contact/i.test(b) - /contact/i.test(a)).slice(0, 4);
}

// One page: { html } or { why }. tries = 2 gives a failed page one more go after retryMs.
async function getPage(fetcher, url, tries, retryMs) {
  let why = 'fetch failed';
  for (let t = 0; t < tries; t++) {
    if (t) await new Promise(r => setTimeout(r, retryMs));
    try {
      const r = await fetcher(url, { headers: HEADERS, redirect: 'follow', signal: AbortSignal.timeout(t ? 12000 : 8000) });
      if (r.ok) return { html: (await r.text()).slice(0, 1500000) };
      why = `http ${r.status}`;
      if (!RETRY_STATUS.has(r.status)) break; // a 404 is an answer, not a failure
    } catch (e) { why = failWhy(e); }
  }
  return { why };
}

// → { ok, page } when the address is on the site; { ok: false, alt, page } when it isn't but a general office address on the same
// domain is; otherwise { ok: false, reason: 'unreachable' | 'not_on_site', why } (why: what the home page answered).
export async function checkPublished(website, email, fetcher = fetch, { retryMs = 1500 } = {}) {
  const addr = String(email || '').trim().toLowerCase(), domain = addr.split('@')[1] || '';
  const site = String(website || domain).trim(); // no website on file: the one their address is on
  let base; try { base = new URL(/^https?:/i.test(site) ? site : 'https://' + site); } catch { return { ok: false, reason: 'unreachable' }; }
  if (!domain || !base.hostname.includes('.')) return { ok: false, reason: 'unreachable' };
  const at = (p) => new URL(p, base.origin).href;
  const queue = [at('/'), at('/contact'), at('/contact-us'), at('/about'), at('/about-us')];
  const seen = new Set();
  let reached = false, alt = null, altPage = null, homeWhy = null;
  for (let i = 0; i < queue.length && seen.size < 8; i++) {
    const url = queue[i].replace(/\/$/, '');
    if (seen.has(url)) continue;
    seen.add(url);
    // The home page gets a second try; the other pages one each (a site that is down is not asked eight times twice).
    const pg = await getPage(fetcher, queue[i], i === 0 ? 2 : 1, retryMs);
    if (pg.why) { if (i === 0) homeWhy = pg.why; continue; }
    const html = pg.html;
    reached = true;
    const { published, shown } = emailsOn(html);
    if (shown.has(addr)) return { ok: true, page: new URL(queue[i]).pathname };
    if (!alt) { // only the domain their address is already on, and only an address that is openly published
      alt = [...published].find(e => e.split('@')[1] === domain && GENERAL.test(e.split('@')[0])) || null;
      if (alt) altPage = new URL(queue[i]).pathname;
    }
    if (i === 0) queue.splice(1, 0, ...contactLinks(html, base.origin)); // their own contact pages before our guesses
  }
  return alt ? { ok: false, alt, page: altPage } : reached ? { ok: false, reason: 'not_on_site' } : { ok: false, reason: 'unreachable', why: homeWhy || 'fetch failed' };
}

// Action #25 (21 Dec): SPF, DKIM and DMARC for the sending domain, read over DNS-over-HTTPS once a day (KV mail_auth) for the
// Sales scorecard. A session can't do DNS lookups (sandbox), so the worker reports it. Cloudflare Email Service signs with DKIM
// under the cf-bounce selector; any other selector found is listed too.
export async function mailAuth(env, { fetcher = fetch, domain = 'housealmanac.co.uk' } = {}) {
  const { kvGet, kvSet } = await import('./util.js');
  const cached = env?.DB ? await kvGet(env, 'mail_auth') : null;
  if (cached) { try { const c = JSON.parse(cached); if (Date.parse(c.at) > Date.now() - 86400e3) return c; } catch { /* refresh */ } }
  const txt = async (name) => {
    const r = await fetcher(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(name)}&type=TXT`, { headers: { accept: 'application/dns-json' } });
    if (!r.ok) throw new Error(`DNS ${r.status}`);
    return ((await r.json()).Answer || []).filter(a => a.type === 16).map(a => String(a.data).replace(/^"|"$/g, '').replace(/"\s*"/g, ''));
  };
  const out = { at: new Date().toISOString(), domain };
  try {
    const spf = (await txt(domain)).filter(t => /^v=spf1/i.test(t));
    out.spf = spf.length === 1 ? { ok: true, record: spf[0].slice(0, 200) } : { ok: false, note: spf.length ? 'more than one SPF record' : 'no SPF record' };
    const dmarc = (await txt(`_dmarc.${domain}`)).filter(t => /^v=DMARC1/i.test(t));
    out.dmarc = dmarc.length ? { ok: true, policy: (dmarc[0].match(/;\s*p=(\w+)/i) || [])[1] || 'none', record: dmarc[0].slice(0, 200) } : { ok: false, note: 'no DMARC record' };
    const dkim = [];
    for (const sel of ['cf-bounce', 'cf2024-1', 'resend', 'google', 'default']) {
      const r = (await txt(`${sel}._domainkey.${domain}`).catch(() => [])).filter(t => /p=/i.test(t));
      if (r.length) dkim.push(sel);
    }
    out.dkim = dkim.length ? { ok: true, selectors: dkim } : { ok: false, note: 'no DKIM key at the usual selectors (cf-bounce, cf2024-1, default)' };
  } catch (e) { out.error = String(e.message).slice(0, 120); }
  if (env?.DB && !out.error) await kvSet(env, 'mail_auth', JSON.stringify(out));
  return out;
}
