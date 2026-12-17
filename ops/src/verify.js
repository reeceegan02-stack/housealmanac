// Checking an agency's email address on its own website before it may be emailed (PECR: only addresses they publish themselves).
// 17 Dec 2026: about 150 of 540 agencies sat "unverified" because the check only read six fixed pages as plain text. It missed
// addresses written as HTML entities or behind Cloudflare's email protection (both shown normally to visitors), and contact pages
// with other names. It now reads those too, follows the site's own contact links, and can fall back to the general office
// address the site publishes when the one the search found isn't there. No imports: tested without the worker (test/outreach.test.mjs).

const EMAIL_RE = /[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+/g;
// General office mailboxes only: never swap to a named person's address.
const GENERAL = /^(info|sales|hello|enquiries|enquiry|contact|contactus|office|mail|property|homes|branch|team)$/;
const UA = 'Mozilla/5.0 (compatible; HouseAlmanac/1.0; +https://housealmanac.co.uk)';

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

// → { ok, page } when the address is on the site; { ok: false, alt, page } when it isn't but a general office address on the same
// domain is; otherwise { ok: false, reason: 'unreachable' | 'not_on_site' }.
export async function checkPublished(website, email, fetcher = fetch) {
  const addr = String(email || '').trim().toLowerCase(), domain = addr.split('@')[1] || '';
  const site = String(website || domain).trim(); // no website on file: the one their address is on
  let base; try { base = new URL(/^https?:/i.test(site) ? site : 'https://' + site); } catch { return { ok: false, reason: 'unreachable' }; }
  if (!domain || !base.hostname.includes('.')) return { ok: false, reason: 'unreachable' };
  const at = (p) => new URL(p, base.origin).href;
  const queue = [at('/'), at('/contact'), at('/contact-us'), at('/about'), at('/about-us')];
  const seen = new Set();
  let reached = false, alt = null, altPage = null;
  for (let i = 0; i < queue.length && seen.size < 8; i++) {
    const url = queue[i].replace(/\/$/, '');
    if (seen.has(url)) continue;
    seen.add(url);
    let html = '';
    try {
      const r = await fetcher(queue[i], { headers: { 'user-agent': UA }, redirect: 'follow', signal: AbortSignal.timeout(7000) });
      if (!r.ok) continue;
      html = (await r.text()).slice(0, 1500000);
    } catch { continue; }
    reached = true;
    const { published, shown } = emailsOn(html);
    if (shown.has(addr)) return { ok: true, page: new URL(queue[i]).pathname };
    if (!alt) { // only the domain their address is already on, and only an address that is openly published
      alt = [...published].find(e => e.split('@')[1] === domain && GENERAL.test(e.split('@')[0])) || null;
      if (alt) altPage = new URL(queue[i]).pathname;
    }
    if (i === 0) queue.splice(1, 0, ...contactLinks(html, base.origin)); // their own contact pages before our guesses
  }
  return alt ? { ok: false, alt, page: altPage } : { ok: false, reason: reached ? 'not_on_site' : 'unreachable' };
}
