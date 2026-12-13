// The investor deck (Reece, 13 Dec 2026): "I want some visual slides maybe 4-5 just telling me this is what has happened. These are the
// changes. Then 3/6/12 months outcomes. Then risks/rewards/good/bad... High level stuff should be passed. Not the workings."
// Five 16:9 slides. The headline numbers on slide 1 are computed by code (investorKpis in company.js); the words and the outcomes
// come from the MD (with the FD's numbers). Kept free of Worker-only imports so it can be rendered and checked locally.
import { esc } from './util.js';

export const SLIDE_W = 1280, SLIDE_H = 720;

const S = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const item = { type: 'object', required: ['head', 'detail'], properties: {
  head: { type: 'string', description: 'The point in 2-6 words, e.g. "No paying customer yet"' },
  detail: { type: 'string', description: 'One short sentence with the number that matters, max 110 characters' },
} };
const outcome = { type: 'object', required: ['orders_month', 'revenue_month_gbp', 'profit_month_gbp', 'cash_left_gbp', 'milestone'], properties: {
  orders_month: { type: 'number', description: 'Paid orders in that month (base case)' },
  revenue_month_gbp: { type: 'number', description: 'Revenue in that month, £' },
  profit_month_gbp: { type: 'number', description: 'Profit (negative = loss) in that month, £, after product, fees, ads and running costs' },
  cash_left_gbp: { type: 'number', description: 'Cash the company holds by then: the £2,000 less all spending plus all takings, £ (negative = more money needed)' },
  milestone: { type: 'string', description: 'What will be true by then, max 80 characters' },
} };
const short = (d) => ({ type: 'array', minItems: 2, maxItems: 3, items: { type: 'string', description: d } });

// The deck the MD fills in (used by the plan and by email_investor). High level only: no workings, no tables of assumptions.
export const DECK_SCHEMA = {
  type: 'object',
  required: ['verdict', 'status', 'happened', 'changes', 'outcomes', 'risks', 'rewards', 'good', 'bad', 'ask'],
  properties: {
    verdict: { type: 'string', description: 'The headline in one sentence a busy investor reads in 5 seconds, max 140 characters' },
    status: { type: 'string', enum: ['green', 'amber', 'red'], description: 'Overall: green on track, amber behind, red not working yet' },
    happened: { type: 'array', minItems: 3, maxItems: 4, items: item, description: 'What has happened (results, not activity lists)' },
    changes: { type: 'array', minItems: 3, maxItems: 4, description: 'What the team is changing, and who owns it', items: { ...item, required: ['head', 'detail', 'owner'],
      properties: { ...item.properties, owner: { type: 'string', enum: ['MD', 'FD', 'Sales', 'Marketing', 'Website', 'Operations', 'R&D'] } } } },
    outcomes: { type: 'object', required: ['m3', 'm6', 'm12', 'downside', 'upside'], description: 'Base case at 3, 6 and 12 months, from the FD\'s numbers', properties: {
      m3: outcome, m6: outcome, m12: outcome,
      downside: { type: 'string', description: 'The downside in one line, max 130 characters' },
      upside: { type: 'string', description: 'The upside in one line, max 130 characters' },
    } },
    risks: short('A risk, max 90 characters'),
    rewards: short('A reward if it works, max 90 characters'),
    good: short('Something going well, max 90 characters'),
    bad: short('Something going badly, max 90 characters'),
    ask: { type: 'string', description: 'What the investor needs to do or decide, max 140 characters, or "Nothing"' },
  },
};

const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);

// Trim and check what the model sent. Returns { deck } or { error } (the error goes back to the model so it can fix it).
export function cleanDeck(d) {
  if (!d || typeof d !== 'object') return { error: 'No deck given.' };
  const miss = DECK_SCHEMA.required.filter(k => d[k] == null || d[k] === '');
  if (miss.length) return { error: `Deck is missing: ${miss.join(', ')}.` };
  const items = (a, n) => (Array.isArray(a) ? a : []).slice(0, n).map(x => ({ head: S(x?.head, 48), detail: S(x?.detail, 130), owner: x?.owner ? S(x.owner, 12) : undefined })).filter(x => x.head);
  const lines = (a) => (Array.isArray(a) ? a : []).slice(0, 3).map(x => S(x, 100)).filter(Boolean);
  const o = d.outcomes || {};
  const oc = (x) => ({ orders_month: Math.round(num(x?.orders_month)), revenue_month_gbp: Math.round(num(x?.revenue_month_gbp)), profit_month_gbp: Math.round(num(x?.profit_month_gbp)),
    cash_left_gbp: Math.round(num(x?.cash_left_gbp)), milestone: S(x?.milestone, 90) });
  const deck = {
    verdict: S(d.verdict, 160), status: ['green', 'amber', 'red'].includes(d.status) ? d.status : 'amber',
    happened: items(d.happened, 4), changes: items(d.changes, 4),
    outcomes: { m3: oc(o.m3), m6: oc(o.m6), m12: oc(o.m12), downside: S(o.downside, 140), upside: S(o.upside, 140) },
    risks: lines(d.risks), rewards: lines(d.rewards), good: lines(d.good), bad: lines(d.bad), ask: S(d.ask, 150) || 'Nothing',
  };
  if (deck.happened.length < 2 || deck.changes.length < 2) return { error: 'Give at least 3 points for "happened" and 3 for "changes".' };
  if (!o.m3 || !o.m6 || !o.m12) return { error: 'Give the base case for m3, m6 and m12.' };
  if (![deck.risks, deck.rewards, deck.good, deck.bad].every(a => a.length)) return { error: 'Give 2-3 lines each for risks, rewards, good and bad.' };
  return { deck };
}

export const money = (v, { sign = false } = {}) => {
  const n = Math.round(num(v));
  const s = '£' + Math.abs(n).toLocaleString('en-GB');
  return n < 0 ? '−' + s : (sign && n > 0 ? '+' + s : s);
};
const monthLabel = (from, add) => {
  const d = new Date(from); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + add);
  return d.toLocaleDateString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' });
};
const longDate = (iso) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Europe/London' });

// kpis: [{ label, value, sub }] (6 tiles, computed by code). meta: { title, date }.
export function deckHtml(deck, kpis, meta, { fontCss = '' } = {}) {
  const date = meta.date || new Date().toISOString();
  const N = 5;
  const head = (i, eyebrow) => `<div class="top"><span>House Almanac &middot; Investor update &middot; ${esc(longDate(date))}</span><span>${i} / ${N}</span></div>
  <div class="eb">${esc(eyebrow)}</div>`;
  const STATUS = { green: 'On track', amber: 'Behind plan', red: 'Not working yet' };
  const o = deck.outcomes;
  const cols = [['3 months', o.m3, 3], ['6 months', o.m6, 6], ['12 months', o.m12, 12]];
  const maxRev = Math.max(1, ...cols.map(c => c[1].revenue_month_gbp));
  const quad = (cls, title, lines) => `<div class="q ${cls}"><h3>${title}</h3><ul>${lines.map(l => `<li>${esc(l)}</li>`).join('')}</ul></div>`;
  const rows = (list, owner) => list.map((x, i) => `<div class="row"><div class="n">${i + 1}</div><div class="t"><b>${esc(x.head)}</b><span>${esc(x.detail)}</span></div>${owner && x.owner ? `<div class="own">${esc(x.owner)}</div>` : ''}</div>`).join('');

  return `<!doctype html><html><head><meta charset="utf-8">
${fontCss ? `<style>${fontCss}</style>` : '<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=Lora:ital,wght@0,500;0,700;1,500&display=swap" rel="stylesheet">'}
<style>
@page{size:${SLIDE_W}px ${SLIDE_H}px;margin:0}
*{box-sizing:border-box}html,body{margin:0;padding:0;background:#f6f1e7}
body{font-family:Inter,Arial,sans-serif;color:#2a241e;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.s{position:relative;width:${SLIDE_W}px;height:${SLIDE_H}px;overflow:hidden;background:#f6f1e7;padding:40px 64px 44px;display:flex;flex-direction:column;break-after:page;page-break-after:always}
.s:last-child{break-after:auto;page-break-after:auto}
.s:before{content:"";position:absolute;left:0;top:0;bottom:0;width:10px;background:#9c3f2a}
.top{display:flex;justify-content:space-between;font:600 13px Inter,sans-serif;letter-spacing:.16em;text-transform:uppercase;color:#8a7d6c}
.eb{font:600 15px Inter,sans-serif;letter-spacing:.22em;text-transform:uppercase;color:#9c3f2a;margin:30px 0 8px}
h1{font:700 50px/1.06 Lora,Georgia,serif;margin:0 0 8px;letter-spacing:-.01em}
h2{font:700 46px/1.08 Lora,Georgia,serif;margin:0 0 26px;letter-spacing:-.01em}
.verdict{display:flex;gap:22px;align-items:center;margin:14px 0 30px}
.verdict p{margin:0;font:italic 500 27px/1.3 Lora,Georgia,serif;border-left:5px solid #9c3f2a;padding:2px 0 2px 20px;flex:1;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.chip{flex:none;font:700 15px Inter,sans-serif;letter-spacing:.14em;text-transform:uppercase;color:#fff;padding:11px 18px;border-radius:999px}
.chip.green{background:#4a7a4f}.chip.amber{background:#b9832a}.chip.red{background:#a8432f}
.kpis{display:grid;grid-template-columns:repeat(3,1fr);gap:18px;flex:1}
.k{background:#fffdf8;border:1px solid #e2d8c6;border-radius:14px;padding:20px 24px;display:flex;flex-direction:column;justify-content:center}
.k .l{font:600 13px Inter,sans-serif;letter-spacing:.16em;text-transform:uppercase;color:#8a7d6c}
.k .v{font:700 46px/1.1 Inter,sans-serif;letter-spacing:-.02em;margin:6px 0 4px}
.k .sub{font:500 17px/1.3 Inter,sans-serif;color:#5b5145;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.list{display:flex;flex-direction:column;gap:16px;flex:1;justify-content:center}
.row{display:flex;align-items:center;gap:22px;background:#fffdf8;border:1px solid #e2d8c6;border-radius:14px;padding:18px 24px}
.row .n{flex:none;width:46px;height:46px;border-radius:50%;background:#2a241e;color:#f6f1e7;font:700 21px/46px Inter,sans-serif;text-align:center}
.row .t{flex:1;min-width:0}
.row b{display:block;font:700 25px/1.2 Inter,sans-serif;letter-spacing:-.01em}
.row span{display:block;font:400 19px/1.35 Inter,sans-serif;color:#5b5145;margin-top:3px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.own{flex:none;font:700 13px Inter,sans-serif;letter-spacing:.14em;text-transform:uppercase;color:#9c3f2a;border:2px solid #9c3f2a;border-radius:999px;padding:7px 14px}
.cols{display:grid;grid-template-columns:repeat(3,1fr);gap:20px;flex:1}
.c{background:#fffdf8;border:1px solid #e2d8c6;border-radius:14px;padding:20px 24px;display:flex;flex-direction:column}
.c .when{font:600 14px Inter,sans-serif;letter-spacing:.16em;text-transform:uppercase;color:#9c3f2a}
.c .when em{font-style:normal;color:#8a7d6c;margin-left:6px}
.c .big{font:700 52px/1.05 Inter,sans-serif;letter-spacing:-.02em;margin:14px 0 2px}
.c .big small{display:block;font:500 17px Inter,sans-serif;color:#5b5145;letter-spacing:0;margin-top:4px}
.bar{height:12px;background:#ebe3d4;border-radius:6px;margin:14px 0 20px;overflow:hidden}.bar i{display:block;height:100%;background:#9c3f2a;border-radius:6px}
.c dl{margin:0;display:grid;grid-template-columns:1fr auto;row-gap:14px;font:500 20px Inter,sans-serif}
.c dt{color:#5b5145}.c dd{margin:0;font-weight:700;text-align:right}
.c dd.neg{color:#a8432f}.c dd.pos{color:#4a7a4f}
.c .ms{margin-top:auto;padding-top:14px;border-top:1px solid #e2d8c6;font:italic 500 18px/1.35 Lora,Georgia,serif;color:#2a241e}
.cases{display:grid;grid-template-columns:1fr 1fr;gap:20px;margin-top:16px;font:500 17px/1.35 Inter,sans-serif;color:#5b5145}
.cases b{font:700 13px Inter,sans-serif;letter-spacing:.16em;text-transform:uppercase;margin-right:10px}
.cases .d b{color:#a8432f}.cases .u b{color:#4a7a4f}
.grid{display:grid;grid-template-columns:1fr 1fr;grid-template-rows:1fr 1fr;gap:18px;flex:1}
.q{background:#fffdf8;border:1px solid #e2d8c6;border-top:6px solid;border-radius:14px;padding:16px 24px}
.q h3{margin:0 0 8px;font:700 14px Inter,sans-serif;letter-spacing:.18em;text-transform:uppercase}
.q ul{margin:0;padding:0 0 0 20px;font:500 19px/1.38 Inter,sans-serif}
.q li{margin:0 0 5px}
.q.good{border-top-color:#4a7a4f}.q.good h3{color:#4a7a4f}
.q.bad{border-top-color:#a8432f}.q.bad h3{color:#a8432f}
.q.rew{border-top-color:#9c3f2a}.q.rew h3{color:#9c3f2a}
.q.risk{border-top-color:#b9832a}.q.risk h3{color:#b9832a}
.ask{margin-top:16px;background:#2a241e;color:#f6f1e7;border-radius:14px;padding:14px 24px;font:500 20px/1.3 Inter,sans-serif;display:flex;gap:16px;align-items:center}
.ask b{font:700 13px Inter,sans-serif;letter-spacing:.18em;text-transform:uppercase;color:#e9b9a6;flex:none}
</style></head><body>

<section class="s">${head(1, `Where we are · day ${Math.max(1, Math.floor((Date.parse(date) - Date.parse('2026-11-09T00:00:00Z')) / 86400e3))}`)}
  <h1>${esc(meta.title || 'Investor update')}</h1>
  <div class="verdict"><p>${esc(deck.verdict)}</p><span class="chip ${deck.status}">${STATUS[deck.status]}</span></div>
  <div class="kpis">${kpis.slice(0, 6).map(k => `<div class="k"><div class="l">${esc(k.label)}</div><div class="v">${esc(k.value)}</div><div class="sub">${esc(k.sub || '')}</div></div>`).join('')}</div>
</section>

<section class="s">${head(2, 'Results')}
  <h2>What has happened</h2>
  <div class="list">${rows(deck.happened)}</div>
</section>

<section class="s">${head(3, 'Actions')}
  <h2>What we're changing</h2>
  <div class="list">${rows(deck.changes, true)}</div>
</section>

<section class="s">${head(4, 'Outcomes · base case')}
  <h2>Where this gets us</h2>
  <div class="cols">${cols.map(([label, c, m]) => `<div class="c">
    <div class="when">${label}<em>${esc(monthLabel(date, m))}</em></div>
    <div class="big">${esc(money(c.revenue_month_gbp))}<small>revenue a month</small></div>
    <div class="bar"><i style="width:${Math.max(2, Math.round(100 * Math.max(0, c.revenue_month_gbp) / maxRev))}%"></i></div>
    <dl><dt>Orders a month</dt><dd>${esc(c.orders_month.toLocaleString('en-GB'))}</dd>
    <dt>Profit a month</dt><dd class="${c.profit_month_gbp < 0 ? 'neg' : c.profit_month_gbp > 0 ? 'pos' : ''}">${esc(money(c.profit_month_gbp))}</dd>
    <dt>Cash in hand</dt><dd class="${c.cash_left_gbp < 0 ? 'neg' : ''}">${esc(money(c.cash_left_gbp))}</dd></dl>
    <div class="ms">${esc(c.milestone)}</div></div>`).join('')}</div>
  <div class="cases"><div class="d"><b>Downside</b>${esc(o.downside)}</div><div class="u"><b>Upside</b>${esc(o.upside)}</div></div>
</section>

<section class="s">${head(5, 'The balance')}
  <h2>Good, bad, risks and rewards</h2>
  <div class="grid">${quad('good', 'Good', deck.good)}${quad('bad', 'Bad', deck.bad)}${quad('rew', 'Rewards', deck.rewards)}${quad('risk', 'Risks', deck.risks)}</div>
  <div class="ask"><b>Needed from you</b><span>${esc(deck.ask)}</span></div>
</section>
</body></html>`;
}

// Plain-text version for the email's text part (and the record kept in KV).
export function deckText(deck, kpis, meta) {
  const o = deck.outcomes;
  const oc = (l, c) => `${l}: ${money(c.revenue_month_gbp)} revenue a month, ${c.orders_month} orders, profit ${money(c.profit_month_gbp)}, ${money(c.cash_left_gbp)} cash in hand. ${c.milestone}`;
  return [
    `${meta.title}: ${deck.verdict}`,
    kpis.map(k => `${k.label}: ${k.value}${k.sub ? ` (${k.sub})` : ''}`).join(' · '),
    'What has happened:\n' + deck.happened.map(x => `- ${x.head}: ${x.detail}`).join('\n'),
    "What we're changing:\n" + deck.changes.map(x => `- ${x.head}: ${x.detail}${x.owner ? ` [${x.owner}]` : ''}`).join('\n'),
    'Outcomes (base case):\n' + [oc('3 months', o.m3), oc('6 months', o.m6), oc('12 months', o.m12)].map(x => '- ' + x).join('\n') + `\nDownside: ${o.downside}\nUpside: ${o.upside}`,
    `Good: ${deck.good.join('; ')}\nBad: ${deck.bad.join('; ')}\nRewards: ${deck.rewards.join('; ')}\nRisks: ${deck.risks.join('; ')}`,
    `Needed from you: ${deck.ask}`,
  ].join('\n\n');
}
