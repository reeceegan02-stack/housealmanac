// Email tests for estate-agent outreach (Reece, 5 Dec 2026: "it makes sense to test multiple emails and see what works").
// Each new agency gets one version of the first email (and the matching follow-up), chosen from its address so it never
// changes. The version is stored on the prospect (prospects.variant) and on the email_sent event, so the dashboard, the
// Monday update and the improvement reviewer can compare positive replies per 100 first emails.
// To start a new test: give it a new name, change the versions in outreach.js, and log it in business/improvements.md.

export const EMAIL_TEST = {
  name: 'agency-first-email-1',
  started: '2026-12-07',
  variants: {
    A: 'Control: the original email (office print below, then the completion-gift offer)',
    B: 'Short: office print first, one ask, buyer gift in one line',
    C: 'Curiosity subject (what the street looked like around 1900) and the reviews angle for buyers',
  },
};

export function pickVariant(email) {
  const keys = Object.keys(EMAIL_TEST.variants);
  let h = 2166136261;
  for (const c of String(email || '').toLowerCase()) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); }
  return keys[(h >>> 0) % keys.length];
}

// Prospect statuses that count as a positive reply (they engaged: interested, replied with a question, sample under way, paid).
export const POSITIVE = ['interested', 'replied', 'sample_in_progress', 'customer'];

// SQL to recognise first emails and follow-ups to agencies in the events table. New emails carry a tag; older ones are
// recognised by their subject line.
export const FIRST_SQL = `(json_extract(detail, '$.tag') = 'first' OR json_extract(detail, '$.subject') LIKE 'The history of %' OR json_extract(detail, '$.subject') LIKE 'A completion gift%')`;
export const FOLLOW_SQL = `(json_extract(detail, '$.tag') = 'follow' OR json_extract(detail, '$.subject') LIKE 'Re: The history of %' OR json_extract(detail, '$.subject') LIKE 'Re: A completion gift%')`;

// Results so far, per version (no personal data: safe for the public status snapshot).
export async function emailTestResults(env) {
  const rows = (await env.DB.prepare(`SELECT variant, status, count(*) AS n FROM prospects WHERE variant IS NOT NULL GROUP BY variant, status`).all()).results;
  const out = {};
  for (const k of Object.keys(EMAIL_TEST.variants)) out[k] = { variant: k, about: EMAIL_TEST.variants[k], emailed: 0, positive: 0, no_thanks: 0, bounced: 0 };
  for (const r of rows) {
    const v = out[r.variant]; if (!v) continue;
    if (['new', 'unverified', 'preview_pending', 'send_failed'].includes(r.status)) continue;
    v.emailed += r.n;
    if (POSITIVE.includes(r.status)) v.positive += r.n;
    if (r.status === 'opted_out') v.no_thanks += r.n;
    if (r.status === 'bounced') v.bounced += r.n;
  }
  const list = Object.values(out).map(v => ({ ...v, positive_per_100: v.emailed ? Math.round(1000 * v.positive / v.emailed) / 10 : null }));
  return { test: EMAIL_TEST.name, started: EMAIL_TEST.started, variants: list };
}
