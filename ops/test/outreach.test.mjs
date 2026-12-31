// Agency address checks, the follow-up cap, the cold-email rule, the public snapshot's name filter and the agent signature.
// No network and no worker: fetch is stubbed, D1 is node's own SQLite, and cloudflare:workers is replaced by a stub.
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
register('data:text/javascript,' + encodeURIComponent(`
export async function resolve(s, c, n) {
  if (s === 'cloudflare:workers') return { url: 'data:text/javascript,export class WorkflowEntrypoint{}', shortCircuit: true };
  if (s === '@cloudflare/puppeteer') return { url: 'data:text/javascript,export default {}', shortCircuit: true };
  if (s.endsWith('.json')) return { url: 'data:text/javascript,' + encodeURIComponent('export default {"items":[{"id":"p1","to":"press@example.org","subject":"Hi","text":"Hello","kind":"press"}]}'), shortCircuit: true };
  return n(s, c);
}`));
const { checkPublished, emailsOn, contactLinks, hasLegalForm } = await import('../src/verify.js');

// ---------- addresses on an agency's site ----------
const cf = (e, k = 0x2a) => [k, ...[...e].map(c => c.charCodeAt(0) ^ k)].map(x => x.toString(16).padStart(2, '0')).join('');
const site = (pages) => async (url) => { const h = pages[new URL(url).pathname.replace(/(.)\/$/, '$1')]; return h == null ? new Response('', { status: 404 }) : new Response(h); };
const W = 'https://www.example.co.uk', A = 'sales@example.co.uk';
assert.equal((await checkPublished(W, A, site({ '/': `<a href="mailto:${A}">` }))).ok, true, 'plain');
assert.equal((await checkPublished(W, A, site({ '/': `<a class="__cf_email__" data-cfemail="${cf(A)}">` }))).ok, true, 'protected');
assert.equal((await checkPublished(W, A, site({ '/': [...A].map(c => `&#${c.charCodeAt(0)};`).join('') }))).ok, true, 'entities');
const deep = await checkPublished(W, A, site({ '/': '<a href="/branches/get-in-touch.html">Contact</a>', '/branches/get-in-touch.html': A }));
assert.deepEqual(deep, { ok: true, page: '/branches/get-in-touch.html' }, 'its own contact link');
const alt = await checkPublished(W, A, site({ '/contact': 'info@example.co.uk jane.smith@example.co.uk' }));
assert.equal(alt.ok, false); assert.equal(alt.alt, 'info@example.co.uk');
assert.equal((await checkPublished(W, A, site({ '/': 'jane.smith@example.co.uk info@other.co.uk' }))).reason, 'not_on_site', 'never a person, never another domain');
assert.equal((await checkPublished(W, A, site({ '/': `<a data-cfemail="${cf('info@example.co.uk')}">` }))).reason, 'not_on_site', 'a protected address only confirms, it is never harvested');
assert.equal((await checkPublished(W, A, async () => { throw new Error('down'); }, { retryMs: 0 })).reason, 'unreachable');
// action #126: a refused or timed-out home page is tried again, like a browser, and the reason is kept
{ let n = 0; const flaky = async (u, init) => { if (new URL(u).pathname === '/' && !n++) return new Response('', { status: 403 }); assert.match(init.headers['user-agent'], /Chrome/); return new Response(A); };
  assert.equal((await checkPublished(W, A, flaky, { retryMs: 0 })).ok, true, 'second try after a 403'); }
{ const v = await checkPublished(W, A, async () => new Response('', { status: 403 }), { retryMs: 0 });
  assert.deepEqual(v, { ok: false, reason: 'unreachable', why: 'http 403' }, 'blocked is unreachable, with the reason, never not_on_site'); }
{ const t = await checkPublished(W, A, async () => { const e = new Error('The operation timed out'); e.name = 'TimeoutError'; throw e; }, { retryMs: 0 });
  assert.equal(t.why, 'timeout'); }
assert.equal((await checkPublished(W, A, site({ '/': 'no address here' }), { retryMs: 0 })).reason, 'not_on_site', '404s on the guessed pages are answers');
assert.equal(contactLinks('<a href="https://facebook.com/contact">', W).length, 0);
assert.ok(emailsOn('x').published.size === 0);
assert.ok(hasLegalForm({ company: 'Example Homes Limited (123)' }) && !hasLegalForm({ company: 'Example & Sons' }) && !hasLegalForm({}));

// ---------- a small D1 on node's SQLite ----------
const sql = new DatabaseSync(':memory:');
const stmt = (q, a = []) => ({ bind: (...b) => stmt(q, b), first: async (c) => { const r = sql.prepare(q).get(...a); return r ? (c ? r[c] : r) : null; },
  all: async () => ({ results: sql.prepare(q).all(...a) }), run: async () => ({ meta: { changes: Number(sql.prepare(q).run(...a).changes) } }) });
const mails = [];
const env = { DB: { prepare: (q) => stmt(q), batch: async (l) => Promise.all(l.map(s => s.run())) }, EMAIL: { send: async (m) => { mails.push(m); return { messageId: 'x' }; } }, FREE_SAMPLES_CAP: '9', PUBLIC_BASE: 'https://x' };
const { ensureSchema, logEvent } = await import('../src/util.js');
await ensureSchema(env);
const o = await import('../src/outreach.js');
const add = (email, status, extra = {}) => { const r = { email, agency: 'Sample Agency', company: 'Sample Ltd', status, domain: email.split('@')[1], created_at: '2026-12-01', ...extra };
  sql.prepare(`INSERT INTO prospects (${Object.keys(r)}) VALUES (${Object.keys(r).map(() => '?')})`).run(...Object.values(r)); };
const count = (w) => sql.prepare(`SELECT count(*) n FROM prospects WHERE ${w}`).get().n;

// ---------- follow-ups: 15 a day in all, one per agency ----------
for (let i = 0; i < 40; i++) add(`a${i}@f${i}.co.uk`, 'emailed', { followup_due: '2026-12-10', last_contact: '2026-12-03', office_json: JSON.stringify({ street: 'Sample Street' }) });
assert.deepEqual(await o.sendFollowUps(env), { sent: 15, waiting: 25 });
assert.deepEqual(await o.sendFollowUps(env), { sent: 0, waiting: 25, capped: true }, 'a second run the same day sends nothing');
assert.equal(mails.length, 15);
assert.ok(!/christmas|gift voucher/i.test(mails[0].html + mails[0].text), 'no Christmas or voucher line to agents');
sql.exec(`UPDATE events SET at = '2026-12-01T10:00:00Z'`);
sql.exec(`UPDATE prospects SET status = 'emailed', followup_due = '2026-12-01' WHERE status = 'followed_up'`);
mails.length = 0;
assert.equal((await o.sendFollowUps(env)).sent, 0, 'agencies already followed up are not followed up again');
assert.equal(mails.length, 0);

// ---------- first emails: Ltd/LLP only; unverified agencies rechecked on their own site ----------
add('new@ok.co.uk', 'new'); add('new@sole.co.uk', 'new', { company: 'Sample & Sons' });
assert.deepEqual((await o.pickBatch(env, 15)).map(p => p.email), ['new@ok.co.uk']);
assert.equal(count(`email = 'new@sole.co.uk' AND status = 'unverified'`), 1);
add('sales@one.co.uk', 'unverified'); add('old@two.co.uk', 'unverified'); add('sales@three.co.uk', 'unverified'); add('x@four.co.uk', 'unverified', { company: 'No form' });
globalThis.fetch = async (u) => { const h = new URL(u).hostname; return new Response(h === 'one.co.uk' ? 'sales@one.co.uk' : h === 'two.co.uk' ? 'info@two.co.uk' : 'nothing'); };
const rc = await o.recheckUnverified(env, 20, { gapMs: 0, retryMs: 0 });
assert.deepEqual(rc, { checked: 4, verified: 2, swapped: 1, not_on_site: 1, unreachable: 0, no_legal_form: 1, unreachable_why: {} });
assert.equal(count(`email IN ('sales@one.co.uk', 'info@two.co.uk') AND status = 'new' AND verify_note LIKE 'published on /%'`), 2);
assert.equal((await o.recheckUnverified(env, 20, { gapMs: 0, retryMs: 0 })).checked, 0, 'not checked again for three days');

// ---------- a weekday with no first emails ----------
assert.equal(await o.zeroSendAlert(env, new Date('2026-12-19T18:00:00Z')), null, 'not at weekends');
const z = await o.zeroSendAlert(env, new Date('2026-12-18T17:00:00Z'));
assert.equal(z.first_emails, 0); assert.ok(z.why);
assert.equal(sql.prepare(`SELECT count(*) n FROM company_alerts`).get().n, 1);
assert.equal(await o.zeroSendAlert(env, new Date('2026-12-18T17:30:00Z')), null, 'once a day');
assert.equal(new Set(o.AREAS).size, o.AREAS.length, 'no area twice');

// ---------- cold email: estate agents only ----------
const ob = await import('../src/outbox.js');
assert.ok(!ob.coldEmailAllowed('press') && !ob.coldEmailAllowed(undefined) && ob.coldEmailAllowed('agent'));

// ---------- finance: a paid office sample is revenue, a free one isn't; first-email days counted apart from follow-ups ----------
const ins = sql.prepare(`INSERT INTO orders (id, created_at, updated_at, source, status, amount_pence) VALUES (?,?,?,?,?,?)`);
const t = new Date().toISOString();
ins.run('HA-1', t, t, 'agent-sample', 'printing', 3000); ins.run('HA-2', t, t, 'agent-sample', 'printing', 0);
const co = await import('../src/company.js');
await logEvent(env, null, 'agent_error', { agent: 'x' });
const card = await co.scorecard(env);
assert.equal(card.finance.revenue_gbp, 30); assert.equal(card.finance.paid_orders, 1);
assert.equal(card.ops.agent_errors_2d, 1);
assert.equal(card.sales.weekdays_without_first_emails_7d, 5);

// ---------- the public snapshot never names an agency ----------
const st = await import('../src/status.js');
const re = st.agencyNameRe([{ agency: 'Oak & Elm', engaged: 0 }, { agency: 'Homes', engaged: 0 }, { agency: 'Larkspur', engaged: 1 }]);
assert.deepEqual(st.redactDeep({ a: ['E1 (Oak and Elm) held', 'Homes sell'], n: 3, b: { c: 'larkspur replied' } }, re), { a: ['E1 ([agency]) held', 'Homes sell'], n: 3, b: { c: '[agency] replied' } });
await logEvent(env, null, 'agent_warning', { note: 'Larkspur Homes asked again' });
add('e@e.co.uk', 'interested', { agency: 'Larkspur Homes' });
const snap = await st.buildStatus({ ...env, ANTHROPIC_API_KEY: '', FILES: { get: async () => null } });
assert.ok(!JSON.stringify(snap).includes('Larkspur'), 'not in the snapshot');
assert.ok(snap.outreach.emails_by_day && snap.outreach.areas.total === o.AREAS.length && snap.company.scorecard, JSON.stringify(snap.company).slice(0, 300));
console.log('outreach tests passed');

// ---------- personal emails to engaged agencies (personal.js, 21 Dec) ----------
{
  const { openingProblem, personalEmail } = await import('../src/personal.js');
  const ok = 'Thank you for hanging the office print in the window, it was lovely to hear it went down well with your team.';
  assert.equal(openingProblem(ok), null, 'a plain thank-you passes');
  assert.match(openingProblem('Thanks!'), /opening/);
  assert.match(openingProblem(ok + ' Our AI does the research.'), /AI/);
  assert.match(openingProblem(ok + ' It can still arrive before Christmas.'), /Christmas/);
  assert.match(openingProblem(ok + ' We can invoice you monthly.'), /up front/);
  assert.match(openingProblem(ok + ' See https://housealmanac.co.uk/agents'), /links/);
  assert.match(openingProblem('Hi Sam, ' + ok), /greeting/);
  assert.match(openingProblem(ok + ' Use AGENCY10 for £10 off.'), /AGENCY10|discount/);
  assert.equal(openingProblem(ok + ' As before, AGENCY10 still applies.', { paying: true }), null, 'AGENCY10 after a paid order');
  assert.match(openingProblem(ok + ' Framed prints are £50.'), /£50/);
  assert.match(openingProblem(ok + ' Framing is £30.'), /£30/, '£30 framing only while their office sample offer is open');
  assert.equal(openingProblem(ok + ' Framing your office print is still £30.', { sampleOffer: true }), null);
  assert.equal(openingProblem(ok + ' To answer your question: £75 framed, or £39 unframed, paid when you approve the proof.'), null);
  const e = personalEmail({ agency: 'Example Homes', opening: ok, paying: false, unframed: true });
  assert.match(e.text, /^Hello,\n\nThank you/);
  assert.match(e.text, /£75 framed.*£39 as an unframed A3/s);
  assert.doesNotMatch(e.text, /AGENCY10|Christmas|http/);
  assert.match(e.text, /Best wishes,\nReece\nHouse Almanac$/);
  assert.match(personalEmail({ agency: 'X', opening: ok, paying: true }).text, /AGENCY10 takes £10 off/);
  assert.doesNotMatch(e.subject, /^(Re: )?(The history of|A completion gift)/, 'never counted as a first email or follow-up');
}

// ---------- SPF, DKIM and DMARC (verify.js mailAuth, action 25) ----------
{
  const { mailAuth } = await import('../src/verify.js');
  const dns = { 'housealmanac.co.uk': ['"v=spf1 include:_spf.mx.cloudflare.net ~all"'], '_dmarc.housealmanac.co.uk': ['"v=DMARC1; p=none; rua=mailto:x@y"'], 'cf-bounce._domainkey.housealmanac.co.uk': ['"v=DKIM1; k=rsa; p=MIIB"'] };
  const fetcher = async (url) => { const n = new URL(url).searchParams.get('name'); return new Response(JSON.stringify({ Answer: (dns[n] || []).map(data => ({ type: 16, data })) })); };
  const r = await mailAuth({}, { fetcher });
  assert.equal(r.spf.ok, true); assert.equal(r.dmarc.policy, 'none'); assert.deepEqual(r.dkim.selectors, ['cf-bounce']);
  const none = await mailAuth({}, { fetcher: async () => new Response(JSON.stringify({})) });
  assert.equal(none.spf.ok, false); assert.equal(none.dmarc.ok, false); assert.equal(none.dkim.ok, false);
}
console.log('personal email and mail auth tests passed');

// ---------- personal send: guards (engaged, Ltd/LLP, once ever, 3 days quiet) ----------
{
  const { sendPersonalAgencyEmail } = await import('../src/personal.js');
  add('hello@warm.co.uk', 'interested', { agency: 'Warm Homes', company: 'Warm Homes Ltd' });
  add('hi@nolegal.co.uk', 'replied', { agency: 'No Legal', company: 'No Legal & Co' });
  add('x@recent.co.uk', 'interested', { agency: 'Recent', company: 'Recent LLP' });
  await logEvent(env, null, 'email_sent', { to: 'x@recent.co.uk', subject: 'Re: The history of Sample Street', tag: 'follow' });
  const agencies = [{ ref: 'E1', email: 'hello@warm.co.uk' }, { ref: 'E2', email: 'hi@nolegal.co.uk' }, { ref: 'E3', email: 'x@recent.co.uk' }];
  const opening = 'Thank you for your reply about the office print, it was good to hear from you.';
  const before = mails.length;
  assert.match(await sendPersonalAgencyEmail({ ...env, NOW: '2026-12-30T10:00:00Z' }, { ref: 'E1', opening }, { agencies, by: 'sales' }), /paused all agency emails until 4 January/); // investor hold (29 Dec)
  env.NOW = '2027-01-05T10:00:00Z';
  assert.match(await sendPersonalAgencyEmail(env, { ref: 'E2', opening }, { agencies, by: 'sales' }), /Held: E2 has no Ltd\/LLP/);
  assert.match(await sendPersonalAgencyEmail(env, { ref: 'E3', opening }, { agencies, by: 'sales' }), /Too soon/);
  assert.match(await sendPersonalAgencyEmail(env, { ref: 'E9', opening }, { agencies, by: 'sales' }), /No engaged agency/);
  assert.match(await sendPersonalAgencyEmail(env, { ref: 'e1', opening: opening + ' Our AI helps.' }, { agencies, by: 'sales' }), /Rejected/);
  assert.match(await sendPersonalAgencyEmail(env, { ref: 'e1', opening }, { agencies, by: 'sales' }), /^Sent to E1/);
  assert.equal(mails.length, before + 1); assert.equal(mails.at(-1).to, 'hello@warm.co.uk'); assert.match(mails.at(-1).text, /free proof/);
  assert.match(await sendPersonalAgencyEmail(env, { ref: 'E1', opening }, { agencies, by: 'sales' }), /already had its personal email/);
  const { FIRST_SQL, FOLLOW_SQL } = await import('../src/variants.js');
  assert.equal(sql.prepare(`SELECT count(*) n FROM events WHERE kind = 'email_sent' AND json_extract(detail, '$.to') = 'hello@warm.co.uk' AND (${FIRST_SQL} OR ${FOLLOW_SQL})`).get().n, 0, 'not counted as outreach');
  const { personalResults } = await import('../src/personal.js');
  assert.equal((await personalResults(env)).sent, 1);
}
console.log('personal send tests passed');

// ---------- actions #127/#133: new agency emails offer the office print free and unframed only ----------
{ const p = { agency: 'Sample Agency', area: 'Sampletown' }, ord = { id: 'HA-TEST01', created_at: '2027-01-04T10:00:00Z' };
  for (const v of ['A', 'B', 'C']) { const t = o.officePreviewEmail(p, 'Sample Street', true, env, ord, v).text; assert.ok(!/£30|framed and ready to hang|\/pay\//.test(t) && /free as an unframed/.test(t), 'first email ' + v); }
  const f = o.officeFollowUpEmail(p, 'Sample Street', true, env, { id: 'HA-TEST02', created_at: '2026-12-10T10:00:00Z' }).text;
  assert.ok(!/£30/.test(f), 'follow-ups too, even for older previews');
  const pr = await import('../src/pricing.js');
  assert.ok(pr.frameUpgradeOffered({ created_at: '2026-12-10T10:00:00Z' }) && !pr.frameUpgradeOffered(ord) && !pr.frameUpgradeOffered({ created_at: '2026-11-10T10:00:00Z' }), 'the £30 link only for previews that offered it'); }
console.log('office offer tests passed');
