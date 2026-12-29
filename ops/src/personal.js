// Personal one-to-one emails to engaged estate agencies (MD actions 35, 60, 64 and 74; 21 Dec 2026).
// Engaged agencies (a positive reply, an office print) only ever got the generic sequence, and 0 of 7 has sent a buyer.
// Sales sends ONE personal email per engaged agency, ever, by ref (E1, E2...): a short opening Sales writes (thanks, or the
// answer to a question they asked) followed by the fixed, MD-approved ask: send the next completion's buyer address and
// message, we email a free proof, and they pay only on approval (£75 framed, £39 unframed; AGENCY10 only after a first paid order).
// Guards: engaged statuses only, Ltd/LLP on record, nothing from us in the last 3 days, one per agency ever, at most 7 a day,
// and the opening may not mention AI, Christmas, invoices or credit, links, or any price/discount the agency isn't entitled to.
// Every send is an email_sent event with tag 'personal' (never counted as a first email or follow-up) plus agency_personal_email.
import PostalMime from 'postal-mime';
import { AGENT_UNFRAMED, sampleIsUnframed } from './pricing.js';
import { hasLegalForm } from './verify.js';
import { logEvent } from './util.js';
import { sendMail } from './mail.js';
import { onHold } from './controls.js';

export const PERSONAL_TEST = { name: 'personal-ask-1', started: '2026-12-21', judge: '2027-01-15' };
export const PERSONAL_PER_DAY = 7;
const domainOf = (e) => String(e || '').split('@')[1]?.toLowerCase() || '';

// Checks the opening Sales writes. Returns null when fine, else the reason. Pure, for tests.
export function openingProblem(text, { paying = false, sampleOffer = false } = {}) {
  const t = String(text || '').trim();
  if (t.length < 20) return 'write an opening of 1-3 sentences (thanks, or the answer to their question)';
  if (t.length > 900) return 'keep the opening under 900 characters';
  if (/\b(AI|A\.I\.|artificial intelligence|ChatGPT|GPT|Claude|LLM|machine learning|algorithm|automated|bot)\b/i.test(t)) return 'never mention AI or automation';
  if (/christmas|xmas|festive|before the 25th/i.test(t)) return 'no Christmas-delivery wording';
  if (/invoice|on account|credit terms|payment terms|pay (us )?later|monthly billing/i.test(t)) return 'payment is always up front per print: no invoicing or terms';
  if (/https?:\/\/|www\.|\S+@\S+\.\w/i.test(t)) return 'no links or email addresses in the opening (plain text, nothing to track)';
  if (/^(hi|hello|dear)\b/i.test(t) || /best wishes|kind regards|\bReece\b/i.test(t)) return 'the greeting and sign-off are added by code: write only the opening';
  if (/discount|% ?off|percent off|promo|voucher|free (framed|frame)/i.test(t) && !(paying && /AGENCY10/.test(t))) return 'no discounts or free framed prints (AGENCY10 only after a first paid order, and the code adds it)';
  if (/AGENCY10/i.test(t) && !paying) return 'AGENCY10 is only for agencies that have paid for a print';
  const allowed = new Set(['75', '39', ...(paying ? ['65'] : []), ...(sampleOffer ? ['30'] : [])]);
  for (const m of t.matchAll(/£\s?(\d+(?:\.\d{2})?)/g)) if (!allowed.has(String(Number(m[1])))) return `£${m[1]} is not a price this agency can be offered (allowed: ${[...allowed].map(x => '£' + x).join(', ')})`;
  return null;
}

export function personalEmail({ agency, opening, paying, unframed = AGENT_UNFRAMED }) {
  const example = agency ? `Welcome home, Sam & Alex, from everyone at ${agency}` : 'Welcome home, Sam & Alex, from all of us';
  const price = unframed ? '£75 framed and ready to hang, or £39 as an unframed A3 print on heavyweight cotton art paper' : '£75 framed and ready to hang';
  const text = `Hello,

${String(opening).trim()}

One small ask for January: when your next buyer completes, just reply with their new address and the message you'd like on the print (for example "${example}"). I'll email you a free proof first, and you only pay once you're happy with it: ${price}, delivered to your branch.${paying ? ' As you have ordered with us before, code AGENCY10 takes £10 off each framed print.' : ''}

Best wishes,
Reece
House Almanac`;
  return { subject: 'A gift for your next completion', text };
}

// Everything we know of one agency's conversation with us: our emails (date, subject, kind) and their emails, read from the
// inbox archive (KV FILES mail-<date>-<rand>.eml, kept 180 days). PRIVATE: only for Sales' prompt, never the snapshot.
export async function archivedMailByDomain(env, domains, { pages = 8 } = {}) {
  const want = new Set(domains.filter(Boolean));
  const keys = {};
  let cursor;
  for (let i = 0; i < pages; i++) {
    const r = await env.FILES.list({ prefix: 'mail-', cursor, limit: 1000 });
    for (const k of r.keys || []) {
      const d = domainOf(k.metadata?.from);
      if (want.has(d)) (keys[d] ||= []).push({ name: k.name, from: String(k.metadata?.from || '').toLowerCase() });
    }
    if (r.list_complete || !r.cursor) break;
    cursor = r.cursor;
  }
  return keys;
}

async function readArchived(env, key) {
  const raw = await env.FILES.get(key, 'arrayBuffer');
  if (!raw) return null;
  const m = await PostalMime.parse(raw);
  const text = String(m.text || String(m.html || '').replace(/<[^>]+>/g, ' ')).split(/\r?\n/);
  const out = [];
  for (const l of text) { if (/^On .+wrote:$/.test(l.trim()) || /^-{2,}\s*Original Message/i.test(l) || /^From: /.test(l)) break; if (!l.startsWith('>')) out.push(l); }
  return { at: (m.date ? new Date(m.date).toISOString() : key.slice(5, 15)).slice(0, 16), from: String(m.from?.address || '').toLowerCase(), subject: String(m.subject || '').slice(0, 140), text: out.join('\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, 1200) };
}

export async function agencyHistories(env, agencies) {
  const doms = agencies.map(a => domainOf(a.email));
  let byDom = {};
  try { byDom = await archivedMailByDomain(env, doms); } catch { /* archive unavailable: our side only */ }
  const out = [];
  for (const a of agencies) {
    const d = domainOf(a.email);
    const ours = (await env.DB.prepare(`SELECT substr(at, 1, 16) at, json_extract(detail, '$.subject') subject, json_extract(detail, '$.tag') tag FROM events
      WHERE kind = 'email_sent' AND lower(json_extract(detail, '$.to')) LIKE ? ORDER BY at LIMIT 12`).bind('%@' + d).all()).results;
    const theirs = [];
    for (const k of (byDom[d] || []).sort((x, y) => x.name.localeCompare(y.name)).slice(-4)) { try { const m = await readArchived(env, k.name); if (m) theirs.push(m); } catch { /* skip */ } }
    out.push({ ref: a.ref, our_emails: ours, their_emails: theirs });
  }
  return out;
}

// The send itself. agencies = engagedAgencies(env) (refs must match what Sales was shown).
export async function sendPersonalAgencyEmail(env, { ref, opening }, { agencies, by }) {
  if (onHold(env.NOW ? new Date(env.NOW) : new Date())) return 'Not sent: the investor paused all agency emails until 4 January.';
  const a = (agencies || []).find(x => x.ref === String(ref || '').toUpperCase().trim());
  if (!a) return `No engaged agency ${ref}. Use the refs from your list (E1, E2...).`;
  const p = await env.DB.prepare('SELECT * FROM prospects WHERE email = ?').bind(a.email).first();
  if (!p || !['interested', 'replied', 'sample_in_progress', 'customer'].includes(p.status)) return `${a.ref} is not an engaged agency now (status ${p?.status}).`;
  if (!hasLegalForm(p)) return `Held: ${a.ref} has no Ltd/LLP on record, so it can't be emailed. Ask R&D to confirm its legal form.`;
  const dom = domainOf(p.email);
  const before = await env.DB.prepare(`SELECT at FROM events WHERE kind = 'email_sent' AND json_extract(detail, '$.tag') = 'personal' AND lower(json_extract(detail, '$.to')) LIKE ? LIMIT 1`).bind('%@' + dom).first();
  if (before) return `${a.ref} already had its personal email (${String(before.at).slice(0, 10)}). One per agency, ever.`;
  const today = new Date().toISOString().slice(0, 10);
  const n = (await env.DB.prepare(`SELECT count(*) n FROM events WHERE kind = 'email_sent' AND json_extract(detail, '$.tag') = 'personal' AND at >= ?`).bind(today).first()).n || 0;
  if (n >= PERSONAL_PER_DAY) return `Daily limit of ${PERSONAL_PER_DAY} personal emails reached: send the rest tomorrow.`;
  const recent = await env.DB.prepare(`SELECT max(at) at FROM events WHERE kind = 'email_sent' AND lower(json_extract(detail, '$.to')) LIKE ?`).bind('%@' + dom).first();
  if (recent?.at && Date.parse(recent.at) > Date.now() - 3 * 86400e3) return `Too soon: we emailed ${a.ref} on ${String(recent.at).slice(0, 10)}. Wait 3 days after our last email.`;
  const paying = p.status === 'customer' || !!(await env.DB.prepare(`SELECT 1 FROM orders WHERE lower(email) LIKE ? AND coalesce(amount_pence, 0) >= 3900 AND source NOT IN ('agent-sample', 'agent-preview') AND status NOT IN ('cancelled', 'refunded') LIMIT 1`).bind('%@' + dom).first());
  const preview = await env.DB.prepare(`SELECT * FROM orders WHERE source = 'agent-preview' AND lower(json_extract(ship_json, '$.agent_domain')) = ? AND status IN ('proof_sent', 'awaiting_payment') ORDER BY created_at DESC LIMIT 1`).bind(dom).first();
  const problem = openingProblem(opening, { paying, sampleOffer: !!(preview && sampleIsUnframed(preview)) });
  if (problem) return `Rejected: ${problem}.`;
  // Write to the person who last wrote to us from that agency (archive), else the published address.
  let lastFrom = p.email;
  try { const k = ((await archivedMailByDomain(env, [dom]))[dom] || []).sort((x, y) => x.name.localeCompare(y.name)).pop(); if (k?.from && domainOf(k.from) === dom && !/no-?reply|mailer/i.test(k.from)) lastFrom = k.from; } catch { /* published address */ }
  const t = personalEmail({ agency: p.agency, opening, paying });
  const r = await sendMail(env, { to: lastFrom, subject: t.subject, text: t.text, fromName: 'Reece Egan-Sheath | House Almanac', dedupeDays: 30, tag: 'personal', variant: PERSONAL_TEST.name });
  if (r?.skipped) return `Not sent (${r.skipped}).`;
  await env.DB.prepare('UPDATE prospects SET last_contact = ? WHERE email = ?').bind(new Date().toISOString(), p.email).run();
  await logEvent(env, null, 'agency_personal_email', { ref: a.ref, by, test: PERSONAL_TEST.name, paying, chars: String(opening).length });
  return `Sent to ${a.ref}. Their reply is handled by the inbox as usual; it counts in sales.personal_emails.`;
}

// Results for the scorecard: personal emails sent and replies since (agent_mail events after the send).
export async function personalResults(env) {
  const sent = (await env.DB.prepare(`SELECT at, lower(json_extract(detail, '$.to')) email FROM events WHERE kind = 'email_sent' AND json_extract(detail, '$.tag') = 'personal'`).all()).results;
  let replied = 0, positive = 0;
  for (const s of sent) {
    const p = await env.DB.prepare(`SELECT agency FROM prospects WHERE lower(email) LIKE ? LIMIT 1`).bind('%@' + domainOf(s.email)).first();
    if (!p?.agency) continue;
    const rs = (await env.DB.prepare(`SELECT json_extract(detail, '$.intent') intent FROM events WHERE kind = 'agent_mail' AND json_extract(detail, '$.agency') = ? AND at > ?`).bind(p.agency, s.at).all()).results;
    if (rs.length) replied++;
    if (rs.some(r => ['interested', 'sample_with_details', 'office_print_yes', 'question'].includes(r.intent))) positive++;
  }
  return { test: PERSONAL_TEST.name, sent: sent.length, replied, positive, judge: PERSONAL_TEST.judge };
}
