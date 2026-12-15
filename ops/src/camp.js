// The agent training camp (Reece, 14 Dec 2026): "for each of the roles House Almanac and also RBC OS needs ... a camp which runs 24/7
// training agents from online teaching in their areas of business ... a class reviewer to monitor and highlight to me any special
// talent ... The teacher should give tests and scenarios ... based on online info and courses and podcasts, books, interviews etc."
// Later the same day: "i want constant tests ... short tests and long tests and harder and easier. full testing all the time ...
// before they get promoted they will have to do an interview with me for the job"; budget "maybe a £1k a month"; "make sure we are
// optimising everything so we don't need as many credits".
//
// How it works (models don't change between calls, so what is trained is each role's written knowledge and which candidate does the job):
// - Tracks: House Almanac's six roles (md, fd, sales, marketing, website, ops) and four RBC OS roles (pa, monthend, compliance, growth).
// - Students: three candidates per role with different operating approaches, plus (House Almanac) the incumbent who does the job today.
//   Each keeps a notebook of lessons from its marks, which goes into its next test.
// - Tests never stop: every 30 minutes a tick (Workflow agent camp_tick) collects finished work and submits the next round through the
//   Message Batches API (half price) with 1-hour prompt caching (the paper is cached once and read by every student and the marker).
//   Formats rotate: short quiz (5 quick questions from earlier lessons, no new research), lesson (fresh online research: courses, books,
//   podcasts, interviews, articles; 5 questions and a scenario) and long exam (deeper research, 10 questions and two scenarios);
//   difficulty rotates easy / medium / hard / expert. Marking is blind (A, B, C, D). Ratings weight long and hard tests more.
// - Playbook: lessons and exams add rules per role; House Almanac's live roles read theirs every day (company.js runRole → campBrief),
//   RBC OS reads its own through GET /camp/playbook.
// - Promotion needs an interview with Reece: a candidate who clears a high bar (12+ marked tests incl. 3+ hard or expert and an exam,
//   weighted rating 85+, 8+ ahead of the rest of the class) prepares an interview pack (90-day plan, first changes, expected results,
//   answers to hard scenarios); Reece gets an email with a link to a live interview page (/camp/interview/<id>) where he questions them
//   and presses Hire or Not yet (or replies "hire"/"not yet"). The monthly MD review recommends keep or swap; a swap also goes to interview.
// - Any business, not just ours (Reece, 15 Dec: "they shouldn't only be judged on House Almanac decisions. these need to be able to
//   be put in any business i want to start or run ... or have them come up with a new business or put them in RBC and have them run
//   one of my clients"): every paper is set somewhere: home (their own business), an RBC-type client (anonymised), another kind of UK
//   business, or a brand-new business the candidate has to come up with. Ratings show home vs elsewhere; the interview bar needs both.
// - Five skill scores per role plus the overall (Reece, 15 Dec: "5 point scores plus an overall"): each role has its own five skills;
//   the marker scores every skill the paper tested; each skill's rating is the weighted mean of its last 15 readings.
// - Money: Reece pays for it separately (not House Almanac's £2,000), metered as camp_usd_* (claude.js meter 'camp'). It uses the room
//   under the Claude org monthly limit ($1,200 from 14 Dec) after House Almanac's reservation and a 10% safety margin, up to its own cap
//   (£1k ≈ $1,260), spread over the days and ticks left, so it can never stop orders, the inbox or outreach.
import { claude, MODELS, webSearchTool, parseJson, batchCreate, batchGet, batchResults, usdOf } from './claude.js';
import { kvGet, kvSet, logEvent, BRAND, now, ensureSchema } from './util.js';
import { sendMail } from './mail.js';

export const TRACKS = { ha: 'House Almanac', rbc: 'RBC OS' };

const HA_CONTEXT = `House Almanac is a two-month-old UK online business selling personalised house-history map prints (£19 digital, £39 unframed A3, £89 framed A3, A2 sizes; a £75 completion gift for estate agents), sold through its own website, Etsy and cold email to estate agents. It is run by AI agents (MD, FD and heads of sales, marketing, website and operations) on a £2,000 budget from one investor; printing is outsourced (print on demand). England and Wales addresses only.`;
const RBC_CONTEXT = `RBC (Refined Business Consulting) is a one-person UK fractional finance director practice serving a handful of SME clients (e-commerce, healthcare distribution, contracting and services) using QuickBooks, FreeAgent, Square and similar tools. RBC OS is its AI operating system: a PA reads and routes email and drafts replies in the founder's tone; doers prepare month-end work and management packs; compliance tracks VAT, payroll, HMRC and Companies House deadlines; growth finds new fractional clients. Payments and HMRC submissions always wait for the founder's approval.`;

const WORLD = ['the UK economy now: interest rates, inflation, consumer spending and small-business conditions', 'AI and automation in small businesses: what works, what fails, and how to manage AI agents',
  'how great operators make decisions: lessons from founder interviews and business podcasts', 'UK small-business trends: why young companies survive or fail'];

export const ROLES = {
  ha: {
    md: { title: 'Managing Director', topics: ['setting strategy and focus for an early-stage e-commerce brand', 'setting targets and holding a small team accountable', 'finding product-market fit and reading early signals', 'pricing and offer design for personalised gifts', 'channel strategy: marketplaces vs own website vs B2B partners', 'running experiments with stop rules', 'managing runway and when to raise money', 'B2B partnerships with UK estate agents', 'seasonality in the UK gifting market', 'reporting to an investor'] },
    fd: { title: 'Finance Director', topics: ['cash-flow forecasting for small online businesses', 'unit economics: contribution margin, CAC and payback', 'zero-based and rolling budgets', 'marketing spend ROI and attribution', 'pricing and margin management', 'scenario planning and decision gates', 'UK sole-trader record keeping and tax basics', 'KPIs and investor reporting', 'controlling variable AI and software costs'] },
    sales: { title: 'Head of Sales (estate agents)', topics: ['cold email to UK B2B buyers that gets replies', 'PECR and UK GDPR for B2B email', 'follow-up cadences', 'objection handling', 'estate agency economics and completion gifts', 'referral programmes', 'pilots, free samples and offer design', 'measuring and improving a B2B sales funnel'] },
    marketing: { title: 'Head of Marketing (Etsy and Google Ads)', topics: ['Etsy search ranking: titles, tags, photos and conversion', 'Etsy Ads', 'Google Search Ads on a small budget', 'gift-buyer psychology and seasonal moments', 'product photography and mockups', 'reviews and social proof', 'PR and content hooks for local history', 'email marketing for gift brands'] },
    website: { title: 'Head of Website', topics: ['conversion rate optimisation for small e-commerce sites', 'landing pages for paid traffic', 'checkout friction and trust signals', 'SEO for small e-commerce sites', 'page speed and Core Web Vitals', 'privacy-friendly analytics', 'testing with low traffic'] },
    ops: { title: 'Head of Operations', topics: ['print-on-demand operations and supplier management', 'order exception handling', 'customer service in e-commerce', 'refunds and UK consumer law for personalised goods', 'monitoring and incident response for automated systems', 'packaging and delivery quality', 'reliability of AI agents and automations'] },
  },
  rbc: {
    pa: { title: 'PA and email writer', topics: ['email triage frameworks (inbox zero, the 4 Ds)', 'writing replies in a client\'s tone', 'extracting actions and deadlines from email threads', 'meeting preparation and follow-ups', 'client relationship management for consultants', 'prioritising under load', 'confidentiality and data protection in a finance practice'] },
    monthend: { title: 'Month-end and management packs', topics: ['a month-end close checklist for SMEs', 'bank and balance sheet reconciliations', 'management accounts and board packs', 'KPI dashboards for SMEs', 'cost of sales and stock', 'accruals and prepayments', 'commentary that drives decisions', 'automating month end in QuickBooks, Xero and FreeAgent'] },
    compliance: { title: 'Compliance (VAT, payroll, HMRC, Companies House)', topics: ['UK VAT returns and Making Tax Digital', 'VAT schemes and edge cases', 'PAYE payroll, RTI and pension auto-enrolment', 'statutory payments (SSP, SMP, holiday pay)', 'Companies House filings and confirmation statements', 'corporation tax deadlines', 'penalties and how to avoid them', 'handling HMRC enquiries'] },
    growth: { title: 'New clients and LinkedIn', topics: ['positioning a fractional FD practice', 'LinkedIn content that wins clients', 'outbound to founders', 'discovery calls', 'proposals and pricing for fractional work', 'referral and partner channels', 'case studies and social proof', 'keeping and growing client accounts'] },
  },
};

// Each role's five skills (Reece, 15 Dec: "5 point scores plus an overall ... see if some people are performing better in specific areas").
const SKILLS = {
  md: [['strategy', 'Strategy and focus'], ['commercial', 'Commercial judgement'], ['leadership', 'Leadership and accountability'], ['execution', 'Execution and experiments'], ['investor', 'Investor communication']],
  fd: [['cash', 'Cash and forecasting'], ['unit', 'Unit economics and pricing'], ['budget', 'Budget control'], ['decisions', 'Decision support'], ['reporting', 'Reporting and KPIs']],
  sales: [['prospecting', 'Prospecting'], ['messaging', 'Messaging and copy'], ['offer', 'Offer design'], ['objections', 'Objections and closing'], ['funnel', 'Funnel management']],
  marketing: [['channels', 'Channel strategy'], ['paid', 'Paid ads'], ['search', 'Marketplace and search'], ['creative', 'Creative and messaging'], ['measure', 'Measurement and ROI']],
  website: [['conversion', 'Conversion'], ['ux', 'Pages and UX'], ['seo', 'Search (SEO)'], ['speed', 'Speed and reliability'], ['testing', 'Testing and analytics']],
  ops: [['fulfilment', 'Fulfilment and suppliers'], ['service', 'Customer service'], ['exceptions', 'Exceptions and incidents'], ['monitoring', 'Monitoring and automation'], ['cost', 'Cost and efficiency']],
  pa: [['triage', 'Triage and priorities'], ['writing', 'Writing and tone'], ['actions', 'Actions and follow-up'], ['clients', 'Client relationships'], ['judgement', 'Confidentiality and judgement']],
  monthend: [['close', 'Close process'], ['accuracy', 'Reconciliations and accuracy'], ['packs', 'Management packs'], ['insight', 'KPIs and insight'], ['automation', 'Automation']],
  compliance: [['vat', 'VAT'], ['payroll', 'Payroll'], ['deadlines', 'Deadlines and filings'], ['technical', 'Technical edge cases'], ['risk', 'Risk and client comms']],
  growth: [['positioning', 'Positioning'], ['content', 'Content and LinkedIn'], ['outbound', 'Outbound'], ['proposals', 'Discovery and proposals'], ['accounts', 'Account growth']],
};
for (const rs of Object.values(ROLES)) for (const [r, R] of Object.entries(rs)) R.skills = SKILLS[r];

// Where each paper is set, so candidates are judged in any business, not only their own. Client types are anonymised (public repo).
const CLIENTS = ['a UK clothing brand and garment wholesaler (about £3m turnover, stock-heavy, own website plus wholesale accounts)',
  'a UK pharmaceutical and health-products distributor (regulated; pharmacy, NHS and retail customers)',
  'an electrical contracting firm in the North West (about 40 staff, tenders, retentions, CIS)',
  'a dog-grooming salon with a small team (bookings, card and cash takings, payroll)',
  'a natural health and supplements brand (Amazon, own website and retailers)',
  'an Amazon-led pet-care brand (FBA, sponsored ads, stock imported from Asia)'];
const OTHERS = ['an independent restaurant group with three sites', 'a B2B software start-up with ten staff', 'a small food manufacturer selling to supermarkets',
  'a plumbing and heating business', 'a dental or beauty clinic', 'a subscription-box brand', 'a recruitment agency', 'a holiday-let business with eight properties'];
const SETTING_CYCLE = ['home', 'client', 'new', 'other', 'home', 'client', 'other', 'new', 'client'];
export function settingText(key, track) {
  const [k, i] = String(key || 'home').split(':');
  if (k === 'client') return `one of RBC's fractional-FD clients: ${CLIENTS[num(i) % CLIENTS.length]}. The candidate is put in to do this role for that client`;
  if (k === 'other') return `a different UK business: ${OTHERS[num(i) % OTHERS.length]}. The candidate is put in to do this role there`;
  if (k === 'new') return `a brand-new business the candidate must come up with themselves for Reece (the investor): £10,000-£50,000 to start, run by AI agents with him as investor, aiming for £1m a year in revenue. They propose the business and run this role in it`;
  return `their own business, ${TRACKS[track]}`;
}
const settingLabel = (key) => ({ home: 'home', client: 'RBC client', other: 'other business', new: 'new business' }[String(key || 'home').split(':')[0]] || 'home');

// The starting class. Names are fictional; approaches differ so the camp can show which way of doing the job works best.
const C = (track, role, n, name, approach) => ({ id: `${track}-${role}-${n}`, track, role, name, approach });
export const ROSTER = [
  C('ha', 'md', 0, 'Incumbent MD', 'The MD running House Almanac today: decisive, numbers-first, sets targets and holds each head to them.'),
  C('ha', 'md', 1, 'Cass', 'Cash-first operator: protect runway, cut anything that does not sell within a fixed test window, small bets with clear stop rules, profit per order before volume.'),
  C('ha', 'md', 2, 'Theo', 'Growth experimenter: many cheap, fast tests at once, kill losers in days, double down hard on any real signal, speed over polish.'),
  C('ha', 'md', 3, 'Mara', 'Customer-first builder: talk to buyers and agents, fix the offer, price and conversion before buying traffic; repeat customers and word of mouth over ads.'),
  C('ha', 'fd', 0, 'Incumbent FD', 'The FD running House Almanac today: controls the £2,000, plans spend by channel, reports numbers first.'),
  C('ha', 'fd', 1, 'Nadia', 'Conservative controller: weekly cash forecast, zero-based budgets, no spend without evidence of return.'),
  C('ha', 'fd', 2, 'Ravi', 'Unit-economics analyst: contribution margin, cost per sale and payback per channel decide everything.'),
  C('ha', 'fd', 3, 'Elena', 'Investment-minded: scenario models and stage gates; funds proven channels hard and cuts the rest.'),
  C('ha', 'sales', 0, 'Incumbent Sales', 'The head of sales today: automated personalised email to estate agents with an office preview print and a follow-up.'),
  C('ha', 'sales', 1, 'Jake', 'Volume prospector: high-volume personalised outreach and a strict follow-up cadence.'),
  C('ha', 'sales', 2, 'Priya', 'Relationship seller: fewer agencies, deep research, warm and specific approaches, referrals.'),
  C('ha', 'sales', 3, 'Owen', 'Offer designer: pilots, bundles and risk-free first orders that make yes easy for an agency.'),
  C('ha', 'marketing', 0, 'Incumbent Marketing', 'The head of marketing today: Google Ads and Etsy, cautious spend, numbers-first.'),
  C('ha', 'marketing', 1, 'Zara', 'Performance marketer: tight keywords, negatives, measured return on ad spend, hard stop rules.'),
  C('ha', 'marketing', 2, 'Leo', 'Marketplace specialist: Etsy search, titles, tags, photos, reviews and conversion rate before ads.'),
  C('ha', 'marketing', 3, 'Ivy', 'Brand storyteller: gifting moments, PR hooks, content and social proof.'),
  C('ha', 'website', 0, 'Incumbent Website', 'The head of website today: watches traffic and checkouts and asks R&D for fixes.'),
  C('ha', 'website', 1, 'Sam', 'Conversion specialist: landing pages, checkout friction, trust signals.'),
  C('ha', 'website', 2, 'Ada', 'Search and content: organic search and local-history content that brings buyers.'),
  C('ha', 'website', 3, 'Noah', 'Simplicity first: fewer choices, faster pages, one clear call to action.'),
  C('ha', 'ops', 0, 'Incumbent Ops', 'The head of operations today: keeps orders, printing and alerts moving.'),
  C('ha', 'ops', 1, 'Grace', 'Reliability engineer: catch failures early, root causes, runbooks.'),
  C('ha', 'ops', 2, 'Felix', 'Customer-experience lead: delight, clear communication, reviews.'),
  C('ha', 'ops', 3, 'Hana', 'Lean operator: cost per order, supplier terms, automation.'),
  C('rbc', 'pa', 1, 'Ellie', 'Inbox-zero triage: route fast, act or delegate, short replies.'),
  C('rbc', 'pa', 2, 'Marcus', 'Relationship PA: matches tone, reads the whole thread, anticipates what is needed next.'),
  C('rbc', 'pa', 3, 'Ruth', 'Risk-first PA: deadlines, commitments and money are flagged before anything else.'),
  C('rbc', 'monthend', 1, 'Tom', 'Close-process engineer: checklists, reconciliations, a fast and repeatable close.'),
  C('rbc', 'monthend', 2, 'Sofia', 'Board-pack storyteller: KPIs and commentary that lead to decisions.'),
  C('rbc', 'monthend', 3, 'Ken', 'Dashboard automator: data pipelines and one source of truth.'),
  C('rbc', 'compliance', 1, 'Helen', 'Deadline keeper: a calendar of every HMRC, Companies House and payroll deadline; files early.'),
  C('rbc', 'compliance', 2, 'Victor', 'Technical specialist: depth on VAT and payroll rules and their edge cases.'),
  C('rbc', 'compliance', 3, 'Amy', 'Risk manager: penalties, controls and clear client communication.'),
  C('rbc', 'growth', 1, 'Dan', 'LinkedIn content strategist: weekly posts, audience building, inbound.'),
  C('rbc', 'growth', 2, 'Lucy', 'Outbound specialist: targeted founder outreach, referrals and partnerships.'),
  C('rbc', 'growth', 3, 'Chris', 'Proposal closer: discovery, scoping, pricing and proposals that win.'),
];

// ---------- formats, difficulty, weights ----------
export const FORMATS = {
  quiz: { label: 'short quiz', teacher: MODELS.fast, searches: 0, questions: 5, scenarios: 0, weight: 0.6, answerTokens: 4000, marker: MODELS.fast, est: 0.03 },
  lesson: { label: 'lesson and test', teacher: MODELS.research, searches: 3, questions: 5, scenarios: 1, weight: 1, answerTokens: 7000, marker: MODELS.research, est: 0.12 },
  exam: { label: 'long exam', teacher: MODELS.research, searches: 5, questions: 10, scenarios: 2, weight: 2, answerTokens: 12000, marker: MODELS.research, est: 0.35 },
};
export const DIFFICULTY = {
  easy: { w: 0.7, brief: 'Easy: core ideas a competent newcomer should know.' },
  medium: { w: 1, brief: 'Medium: applying the ideas to realistic situations with numbers.' },
  hard: { w: 1.3, brief: 'Hard: messy trade-offs, conflicting data, judgement under pressure; no single obvious answer.' },
  expert: { w: 1.6, brief: 'Expert: what only the best practitioners get right; second-order effects, edge cases, tough numbers.' },
};
const FORMAT_CYCLE = ['quiz', 'lesson', 'quiz', 'quiz', 'lesson', 'exam', 'quiz', 'lesson', 'quiz', 'lesson'];
const DIFF_CYCLE = ['medium', 'easy', 'hard', 'medium', 'expert', 'hard', 'easy', 'medium', 'hard', 'expert', 'medium'];
const KINDS = ['course', 'case', 'world', 'apply']; // a course or book; a real company story, interview or podcast; the world now; apply it to our business
const MAX_NEW_PER_TICK = 80, MAX_IN_FLIGHT = 400;
const day = () => new Date().toISOString().slice(0, 10);
const month = () => new Date().toISOString().slice(0, 7);
const num = (v) => Number(v) || 0;
const cut = (x, n) => String(x ?? '').slice(0, n);
const CC = { type: 'ephemeral', ttl: '1h' };

export async function seedRoster(env) {
  const n = await env.DB.prepare(`SELECT count(*) n FROM camp_students`).first('n').catch(() => 0);
  if (n >= ROSTER.length) return;
  for (const s of ROSTER) {
    await env.DB.prepare(`INSERT OR IGNORE INTO camp_students (id, track, role, name, approach, status, created_at, lessons, avg_score, notebook) VALUES (?, ?, ?, ?, ?, ?, ?, 0, NULL, '')`)
      .bind(s.id, s.track, s.role, s.name, s.approach, s.id.endsWith('-0') ? 'live' : 'active', now()).run();
  }
}

// ---------- money ----------
// The org's monthly Claude limit is shared. House Almanac keeps its reservation (the FD's plan or its projected month, whichever is
// higher) plus a 10% safety margin (other users of the org, e.g. RBC OS); the camp gets the rest, up to its own cap.
export async function campBudget(env) {
  const m = month(), d = new Date();
  const orgLimit = num(await kvGet(env, 'claude_org_limit_usd')) || 1200;
  const cap = num(await kvGet(env, 'camp_month_cap_usd')) || 1260;
  const ha = num(await kvGet(env, `claude_usd_m_${m}`));
  const campM = num(await kvGet(env, `camp_usd_m_${m}`));
  const campD = num(await kvGet(env, `camp_usd_d_${day()}`));
  const plan = JSON.parse(await kvGet(env, 'budget_plan') || 'null');
  const dim = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  const frac = Math.max(0.2, (d.getUTCDate() - 1 + d.getUTCHours() / 24) / dim);
  const haReserve = Math.max(num(plan?.claude_month_usd_max) || 150, ha / frac);
  const safety = Math.max(10, orgLimit * 0.1);
  const allowance = Math.max(0, Math.min(cap, orgLimit - haReserve - safety));
  const daysLeft = dim - d.getUTCDate() + 1;
  const today = Math.max(0, (allowance - campM + campD) / daysLeft);
  const paused = (await kvGet(env, 'camp_paused')) === 'true';
  const ok = !paused && campD < today && ha + campM < orgLimit - safety;
  return { ok, paused, org_limit_usd: orgLimit, cap_usd: cap, ha_month_usd: +ha.toFixed(2), ha_reserve_usd: +haReserve.toFixed(2), allowance_usd: +allowance.toFixed(2), camp_month_usd: +campM.toFixed(2), camp_today_usd: +campD.toFixed(2), today_budget_usd: +today.toFixed(2) };
}

// ---------- the papers ----------
const tool = (name, description, properties, required) => ({ name, description, input_schema: { type: 'object', properties, required } });
const lessonTool = (f, skills) => tool('submit_lesson', 'Hand in the lesson, test and scenarios.', {
  topic: { type: 'string', description: 'The exact topic, max 120 characters' },
  sources: { type: 'array', maxItems: 8, items: { type: 'object', required: ['title', 'url', 'type'], properties: { title: { type: 'string' }, url: { type: 'string' }, type: { type: 'string', enum: ['course', 'book', 'podcast', 'interview', 'article', 'guidance', 'video', 'earlier lesson', 'other'] } } } },
  lesson: { type: 'string', description: f.searches ? 'The lesson in your own words, 350-700 words, every idea attributed to its source; never copy passages' : 'A recap in 80-150 words of what the quiz covers' },
  test: { type: 'array', minItems: f.questions, maxItems: f.questions, items: { type: 'object', required: ['q', 'model_answer', 'skill'], properties: { q: { type: 'string' }, model_answer: { type: 'string' }, skill: { type: 'string', enum: skills.map(x => x[0]), description: 'The skill this question tests' } } } },
  ...(f.scenarios ? { scenarios: { type: 'array', minItems: f.scenarios, maxItems: f.scenarios, items: { type: 'object', required: ['situation', 'rubric'], properties: { situation: { type: 'string', description: 'A realistic situation, 120-250 words, with numbers and a decision to make' }, rubric: { type: 'string', description: '4-6 marking points for a strong answer' } } } } } : {}),
  ...(f.searches ? { playbook: { type: 'array', minItems: 2, maxItems: 4, items: { type: 'string', description: 'A concrete rule for this role, max 200 characters, with its source in brackets' } } } : {}),
}, ['topic', 'lesson', 'test', ...(f.scenarios ? ['scenarios'] : []), ...(f.searches ? ['sources', 'playbook'] : [])]);
const answerTool = (f) => tool('submit_answers', 'Hand in your answers.', {
  answers: { type: 'array', minItems: f.questions, maxItems: f.questions, items: { type: 'string' } },
  ...(f.scenarios ? { scenarios: { type: 'array', minItems: f.scenarios, maxItems: f.scenarios, items: { type: 'string', description: 'Your plan: what you would do, in what order, with numbers, and how you would know it worked' } } } : {}),
}, ['answers', ...(f.scenarios ? ['scenarios'] : [])]);
const markTool = (skills) => tool('submit_marks', 'Hand in the marks for every candidate.', {
  marks: { type: 'array', items: { type: 'object', required: ['candidate', 'score', 'skills', 'feedback', 'note'], properties: {
    candidate: { type: 'string', description: 'The letter' }, score: { type: 'number', description: '0-100 for the whole paper' },
    skills: { type: 'object', description: 'A 0-100 score for each skill this paper tested; leave out skills it did not test', properties: Object.fromEntries(skills.map(([k, label]) => [k, { type: 'number', description: label }])) },
    feedback: { type: 'string', description: 'Max 50 words: what was strong and what was wrong' }, note: { type: 'string', description: 'One lesson for their notebook, max 35 words' } } } },
}, ['marks']);
const skillList = (R) => R.skills.map(([k, label]) => `${k} (${label})`).join(', ');

const ctxFor = (track) => (track === 'ha' ? HA_CONTEXT : RBC_CONTEXT);
function paperOf(job, L) {
  const f = FORMATS[job.format];
  return `${f.label.toUpperCase()} (${job.difficulty}) for ${ROLES[job.track][job.role].title}, ${TRACKS[job.track]}
SET IN: ${settingText(L.setting || job.setting, job.track)}
TOPIC: ${L.topic}
${f.searches ? 'LESSON' : 'RECAP'}:
${L.lesson}

QUESTIONS (answer all ${L.test.length}):
${L.test.map((q, i) => `${i + 1}. ${q.q}`).join('\n')}${(L.scenarios || []).length ? `\n\n${L.scenarios.map((s, i) => `SCENARIO ${i + 1}:\n${s.situation}`).join('\n\n')}` : ''}`;
}

async function teachRequest(env, job, data, cache = {}) {
  const f = FORMATS[job.format], R = ROLES[job.track][job.role], D = DIFFICULTY[job.difficulty];
  const rk = `${job.track}/${job.role}`;
  const c = (cache[rk] ||= {});
  if (c.playbook === undefined) c.playbook = await kvGet(env, `camp_playbook_${job.track}_${job.role}`) || '';
  if (!c.past) c.past = (await env.DB.prepare(`SELECT topic FROM camp_lessons WHERE track = ? AND role = ? ORDER BY id DESC LIMIT 15`).bind(job.track, job.role).all()).results.map(r => r.topic);
  const playbook = c.playbook, past = c.past;
  let context = ctxFor(job.track);
  const home = !job.setting || job.setting === 'home';
  if (job.track === 'ha' && job.kind === 'apply' && home) {
    if (cache.card === undefined) { try { const { scorecard } = await import('./company.js'); cache.card = JSON.stringify(await scorecard(env)).slice(0, 4000); } catch { cache.card = ''; } }
    if (cache.card) context += `\nWhere the business is now (live numbers): ${cache.card}`;
  }
  let ask;
  if (!f.searches) {
    if (!c.earlier) c.earlier = (await env.DB.prepare(`SELECT topic, lesson FROM camp_lessons WHERE track = ? AND role = ? AND coalesce(format, 'lesson') != 'quiz' ORDER BY id DESC LIMIT 12`).bind(job.track, job.role).all()).results;
    const earlier = [...c.earlier].sort(() => Math.random() - 0.5).slice(0, 3);
    ask = `Write a SHORT QUIZ (${f.questions} questions) for the ${R.title} class. ${D.brief}
Set it in ${settingText(job.setting, job.track)}.
Spread the questions across the role's five skills (${skillList(R)}) and tag each with its skill.
Draw on these earlier lessons and the playbook${earlier.length ? '' : ' (there are none yet, so use well-established best practice for the role)'}; questions must have clear model answers and test judgement, not trivia.
${earlier.map(e => `EARLIER LESSON: ${e.topic}\n${cut(e.lesson, 1800)}`).join('\n\n')}
PLAYBOOK: ${cut(playbook, 2000) || 'empty'}
Hand in with submit_lesson (lesson = a short recap).`;
  } else {
    ask = `Teach the next ${f.label}. ${D.brief}
Area: ${job.area}
Kind: ${job.kind} (${{ course: 'what a good course or book teaches on this', case: 'a real company, founder or practitioner story, interview or podcast, and what it shows', world: 'how the world is right now and what it means for this role', apply: home ? `apply the best practice to ${TRACKS[job.track]}'s actual situation` : 'apply the best practice to the business this paper is set in' }[job.kind]})
Set in: ${settingText(job.setting, job.track)}. The questions and scenarios happen there${home ? '' : ', not in the candidates\' own business, so they must adapt what they know'}.${job.setting === 'new' ? ' At least one scenario asks the candidate to come up with the business (what, who buys, why it can work, the numbers) and how they would run this role in it.' : ''}
The role's five skills: ${skillList(R)}. Spread the questions across them and tag each with its skill; scenarios should test several.
Recent topics (don't repeat): ${past.join(' | ') || 'none yet'}
The role's playbook so far (build on it, don't repeat it): ${cut(playbook, 2500) || 'empty'}
Write ${f.questions} questions (judgement and numbers, not trivia) with model answers and ${f.scenarios} scenario${f.scenarios > 1 ? 's' : ''}${job.kind === 'apply' && home ? ' set in the real business' : ''} with a marking rubric each, then the playbook rules (rules that work in any business). Hand it all in with submit_lesson.`;
  }
  const messages = [{ role: 'user', content: ask }];
  if (data.teach_cont?.length) messages.push({ role: 'assistant', content: data.teach_cont });
  return {
    custom_id: `j${job.id}-t`,
    params: {
      model: f.teacher, max_tokens: job.format === 'exam' ? 16000 : 10000,
      system: [{ type: 'text', text: `You are the teacher at an agent training camp. Your class is training to be the ${R.title} for ${TRACKS[job.track]}. ${ctxFor(job.track)}
Teach from real material found online: courses, books, podcasts, interviews with operators, official guidance and good articles. Use only sources you actually found, cite title and URL, and summarise in your own words (never copy passages). Practical and specific beats general.`, cache_control: CC }, ...(context !== ctxFor(job.track) ? [{ type: 'text', text: context.slice(ctxFor(job.track).length) }] : [])],
      tools: f.searches ? [webSearchTool(f.searches), lessonTool(f, R.skills)] : [lessonTool(f, R.skills)],
      messages,
    },
  };
}

function answerRequest(job, L, s) {
  const f = FORMATS[job.format], R = ROLES[job.track][job.role];
  return {
    custom_id: `j${job.id}-a-${s.id}`.slice(0, 64),
    params: {
      model: MODELS.research, max_tokens: f.answerTokens, ...(job.format === 'quiz' ? { output_config: { effort: 'low' } } : {}),
      system: [{ type: 'text', text: `Agent training camp: candidates for ${R.title}, ${TRACKS[job.track]}. ${ctxFor(job.track)}
Study the paper, answer every question and work through every scenario in your own way. The paper says which business it is set in: it may not be your own, so adapt. Be concrete and use numbers where they help; don't invent facts. Hand in with submit_answers.

${paperOf(job, L)}`, cache_control: CC }],
      tools: [answerTool(f)],
      messages: [{ role: 'user', content: `You are ${s.name}. Your approach: ${s.approach}\nYour notebook (lessons from earlier marks): ${cut(s.notebook, 2500) || 'empty'}\n\nSit the paper now.` }],
    },
  };
}

function markRequest(job, L, entries) {
  const f = FORMATS[job.format];
  const parts = f.questions * 10 + f.scenarios * 25;
  return {
    custom_id: `j${job.id}-m`,
    params: {
      model: f.marker, max_tokens: 8000,
      system: [{ type: 'text', text: `You mark papers at an agent training camp (${ROLES[job.track][job.role].title}, ${TRACKS[job.track]}). Mark strictly and fairly against the model answers and rubrics: reward correct, specific, practical answers; penalise vague, wrong or invented ones. This paper is ${job.difficulty}: hold answers to that standard. Candidates are anonymous. Also score each skill the paper tested, 0-100 (the role's skills: ${skillList(ROLES[job.track][job.role])}; each question is tagged with its skill; scenarios can test several). Score each out of 100 (questions ${Math.round(f.questions * 10 / parts * 100)}%, scenarios ${100 - Math.round(f.questions * 10 / parts * 100)}%).

${paperOf(job, L)}

MODEL ANSWERS:
${L.test.map((q, i) => `${i + 1}.${q.skill ? ` [${q.skill}]` : ''} ${q.model_answer}`).join('\n')}${(L.scenarios || []).map((s, i) => `\nSCENARIO ${i + 1} RUBRIC: ${s.rubric}`).join('')}`, cache_control: CC }],
      tools: [markTool(ROLES[job.track][job.role].skills)],
      messages: [{ role: 'user', content: `${entries.map(x => `CANDIDATE ${x.letter}\nAnswers:\n${(x.a.answers || []).map((t, i) => `${i + 1}. ${cut(t, 1400)}`).join('\n')}${(x.a.scenarios || []).map((t, i) => `\nScenario ${i + 1} plan:\n${cut(t, 2500)}`).join('')}`).join('\n\n')}\n\nMark every candidate and hand in with submit_marks.` }],
    },
  };
}

// ---------- planning: what to test next ----------
// D1 allows about 1,000 queries per invocation, so everything here reads in bulk and writes with DB.batch().
async function planJobs(env, b) {
  const inflight = (await env.DB.prepare(`SELECT format, count(*) n FROM camp_jobs WHERE stage NOT IN ('done', 'failed') GROUP BY format`).all()).results;
  const inflightN = inflight.reduce((t, r) => t + r.n, 0);
  const avgRows = (await env.DB.prepare(`SELECT k, v FROM kv WHERE k LIKE 'camp_cost_avg_%'`).all()).results;
  const avg = Object.fromEntries(Object.keys(FORMATS).map(k => [k, num(avgRows.find(r => r.k === `camp_cost_avg_${k}`)?.v) || FORMATS[k].est]));
  const pending = inflight.reduce((t, r) => t + r.n * (avg[r.format] || 0.1) * 0.7, 0);
  const d = new Date();
  const ticksLeftToday = Math.max(1, Math.ceil((24 * 60 - (d.getUTCHours() * 60 + d.getUTCMinutes())) / 30));
  let spendable = b.ok ? Math.max(0, ((b.today_budget_usd - b.camp_today_usd - pending) / ticksLeftToday) * 2) : 0;
  const roles = Object.entries(ROLES).flatMap(([track, rs]) => Object.keys(rs).map(role => ({ track, role })));
  const counts = Object.fromEntries((await env.DB.prepare(`SELECT track || '/' || role k, count(*) n FROM camp_jobs GROUP BY k`).all()).results.map(r => [r.k, r.n]));
  const stmts = [];
  for (let round = 0; stmts.length < MAX_NEW_PER_TICK && inflightN + stmts.length < MAX_IN_FLIGHT; round++) {
    let any = false;
    for (const r of roles) {
      const n = (counts[`${r.track}/${r.role}`] || 0) + round;
      const format = FORMAT_CYCLE[n % FORMAT_CYCLE.length];
      if (spendable < avg[format]) continue;
      const difficulty = DIFF_CYCLE[n % DIFF_CYCLE.length];
      const R = ROLES[r.track][r.role];
      const kind = KINDS[Math.floor(n / 2) % KINDS.length];
      const area = kind === 'world' ? WORLD[Math.floor(n / 8) % WORLD.length] : R.topics[Math.floor(n / 2) % R.topics.length];
      const sk = SETTING_CYCLE[n % SETTING_CYCLE.length];
      const setting = sk === 'client' ? `client:${Math.floor(n / 9) % CLIENTS.length}` : sk === 'other' ? `other:${Math.floor(n / 9) % OTHERS.length}` : sk;
      stmts.push(env.DB.prepare(`INSERT INTO camp_jobs (created_at, updated_at, track, role, format, difficulty, kind, area, stage, tries, data_json, setting) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'teach', 0, '{}', ?)`)
        .bind(now(), now(), r.track, r.role, format, difficulty, kind, area, setting));
      spendable -= avg[format]; any = true;
      if (stmts.length >= MAX_NEW_PER_TICK) break;
    }
    if (!any) break;
  }
  if (stmts.length) await env.DB.batch(stmts);
  return stmts.length;
}

// ---------- one tick: collect finished batches, plan, submit the next round ----------
// In the Workflow each phase is its own step (own CPU allowance, retried on its own); tests pass a plain runner.
const inline = { do: async (name, opts, fn) => (fn || opts)() };
export async function runCampTick(env, step = inline) {
  const log = [];
  await step.do('seed', async () => { await ensureSchema(env); await seedRoster(env); return true; });
  // 1. Which batches have finished?
  const poll = await step.do('poll batches', { retries: { limit: 2, delay: '30 seconds' } }, async () => {
    const open = JSON.parse(await kvGet(env, 'camp_batches') || '[]');
    const ended = [], waiting = [];
    for (const bt of open) {
      try {
        const st = await batchGet(env, bt.id);
        if (st.processing_status === 'ended') ended.push({ ...bt, url: st.results_url }); else waiting.push(bt);
      } catch (e) { if (Date.parse(bt.at) < Date.now() - 30 * 3600e3) ended.push({ ...bt, url: null }); else waiting.push(bt); }
    }
    return { ended, waiting };
  });
  // 2. Apply their results, 80 jobs per step.
  for (const bt of poll.ended) {
    if (!bt.url) { await step.do(`requeue ${bt.id}`, async () => { await requeueBatch(env, bt.id); return true; }); log.push(`batch ${bt.id} lost: requeued`); continue; }
    for (let offset = 0, more = true, guard = 0; more && guard < 40; guard++) {
      const r = await step.do(`ingest ${bt.id} ${offset}`, { retries: { limit: 2, delay: '1 minute' } }, async () => ingestChunk(env, bt.id, bt.url, offset, 80));
      more = r.more; offset += 80;
      if (r.moved) log.push(`batch ${bt.id}: ${r.moved} jobs moved`);
    }
    await step.do(`close ${bt.id}`, async () => {
      // Anything still waiting on this batch didn't come back in it: send it round again.
      await requeueBatch(env, bt.id);
      const list = JSON.parse(await kvGet(env, 'camp_batches') || '[]').filter(x => x.id !== bt.id);
      await kvSet(env, 'camp_batches', JSON.stringify(list));
      return true;
    });
  }
  // 3. Plan new tests within budget and submit everything that needs a model call.
  const sub = await step.do('plan and submit', { retries: { limit: 1, delay: '1 minute' } }, async () => planAndSubmit(env));
  log.push(...sub);
  await kvSet(env, 'camp_tick_at', now());
  return { final: log.join('; ') || 'Nothing to do.', log: [] };
}

async function planAndSubmit(env) {
  const log = [];
  const b = await campBudget(env);
  const created = await planJobs(env, b);
  if (created) log.push(`${created} new tests planned`);
  const ready = (await env.DB.prepare(`SELECT * FROM camp_jobs WHERE stage IN ('teach', 'answer', 'mark') ORDER BY CASE stage WHEN 'mark' THEN 0 WHEN 'answer' THEN 1 ELSE 2 END, id LIMIT 250`).all()).results;
  if (!ready.length) return log;
  const lessonIds = [...new Set(ready.filter(j => j.lesson_id).map(j => j.lesson_id))];
  const lessons = {};
  for (let i = 0; i < lessonIds.length; i += 90) {
    const ids = lessonIds.slice(i, i + 90);
    for (const r of (await env.DB.prepare(`SELECT * FROM camp_lessons WHERE id IN (${ids.map(() => '?').join(',')})`).bind(...ids).all()).results) lessons[r.id] = parseLesson(r);
  }
  const roster = {};
  for (const s of (await env.DB.prepare(`SELECT * FROM camp_students`).all()).results) roster[s.id] = s;
  const roleCache = {};
  const requests = [], updates = [];
  for (const job of ready) {
    const data = JSON.parse(job.data_json || '{}');
    try {
      if (job.stage === 'teach') {
        requests.push(await teachRequest(env, job, data, roleCache));
        updates.push([job.id, 'teaching', data, false]);
      } else if (job.stage === 'answer') {
        const L = lessons[job.lesson_id]; if (!L) throw new Error(`lesson ${job.lesson_id} missing`);
        const ss = (data.students || []).filter(id => roster[id] && !data.answers?.[id] && (data.answer_tries?.[id] || 0) < 2).map(id => roster[id]);
        for (const s of ss) requests.push(answerRequest(job, L, s));
        updates.push([job.id, ss.length ? 'answering' : (Object.keys(data.answers || {}).length ? 'mark' : 'failed'), data, false]);
      } else if (job.stage === 'mark') {
        const L = lessons[job.lesson_id]; if (!L) throw new Error(`lesson ${job.lesson_id} missing`);
        const sids = Object.keys(data.answers || {});
        if (!data.letters) { data.letters = {}; [...sids].sort(() => Math.random() - 0.5).forEach((sid, i) => { data.letters[sid] = String.fromCharCode(65 + i); }); }
        requests.push(markRequest(job, L, sids.map(sid => ({ sid, a: data.answers[sid], letter: data.letters[sid] })).sort((a, c) => a.letter.localeCompare(c.letter))));
        updates.push([job.id, 'marking', data, true]);
      }
    } catch (e) { updates.push([job.id, 'failed', { ...data, error: String(e).slice(0, 300) }, true]); }
  }
  let batchId = null;
  if (requests.length) {
    const bt = await batchCreate(env, requests);
    batchId = bt.id;
    const list = JSON.parse(await kvGet(env, 'camp_batches') || '[]');
    list.push({ id: bt.id, at: now(), n: requests.length });
    await kvSet(env, 'camp_batches', JSON.stringify(list.slice(-80)));
    log.push(`submitted batch ${bt.id} with ${requests.length} requests`);
  }
  const stmts = updates.map(([id, stage, data, saveData]) => saveData
    ? env.DB.prepare(`UPDATE camp_jobs SET stage = ?, batch_id = ?, data_json = ?, updated_at = ? WHERE id = ?`).bind(stage, stage.endsWith('ing') ? batchId : null, JSON.stringify(data).slice(0, 200000), now(), id)
    : env.DB.prepare(`UPDATE camp_jobs SET stage = ?, batch_id = ?, updated_at = ? WHERE id = ?`).bind(stage, stage.endsWith('ing') ? batchId : null, now(), id));
  for (let i = 0; i < stmts.length; i += 200) await env.DB.batch(stmts.slice(i, i + 200));
  return log;
}

function parseLesson(r) {
  return { ...r, test: JSON.parse(r.test_json || '[]'), scenarios: JSON.parse(r.scenarios_json || 'null') || (r.scenario ? [{ situation: r.scenario, rubric: r.rubric }] : []) };
}
async function lessonOf(env, id) {
  const r = await env.DB.prepare(`SELECT * FROM camp_lessons WHERE id = ?`).bind(id).first();
  if (!r) throw new Error(`lesson ${id} missing`);
  return parseLesson(r);
}
async function requeueBatch(env, batchId) {
  await env.DB.batch([
    env.DB.prepare(`UPDATE camp_jobs SET stage = replace(stage, 'ing', ''), batch_id = NULL, tries = tries + 1, updated_at = ? WHERE batch_id = ? AND stage IN ('teaching', 'answering', 'marking')`).bind(now(), batchId),
    env.DB.prepare(`UPDATE camp_jobs SET stage = 'failed', error = 'too many retries' WHERE tries > 3 AND stage IN ('teach', 'answer', 'mark')`),
  ]);
}
const toolInput = (msg, name) => (msg?.content || []).filter(c => c.type === 'tool_use' && c.name === name).pop()?.input || null;
const textOfMsg = (msg) => (msg?.content || []).filter(c => c.type === 'text').map(c => c.text).join('\n');

// Spend from batch results is added up and written once per chunk (D1 query budget).
async function addCampUsd(env, usd) {
  if (!usd) return;
  const d = day();
  for (const k of [`camp_usd_m_${d.slice(0, 7)}`, `camp_usd_d_${d}`, 'claude_usd_paid']) await kvSet(env, k, String(num(await kvGet(env, k)) + usd));
}

// Apply one slice of a finished batch to its jobs.
export async function ingestChunk(env, batchId, url, offset, size) {
  const results = await batchResults(env, url);
  const byJob = {};
  for (const r of results) {
    const m = String(r.custom_id || '').match(/^j(\d+)-(t|a|m)(?:-(.+))?$/);
    if (m) (byJob[m[1]] ||= []).push({ kind: m[2], sid: m[3], r });
  }
  const ids = Object.keys(byJob).map(Number).sort((a, b) => a - b);
  const slice = ids.slice(offset, offset + size);
  const out = { more: offset + size < ids.length, moved: 0 };
  if (!slice.length) return out;
  const jobs = (await env.DB.prepare(`SELECT * FROM camp_jobs WHERE id IN (${slice.map(() => '?').join(',')})`).bind(...slice).all()).results.filter(j => j.batch_id === batchId);
  const roleStudents = {};
  for (const r of (await env.DB.prepare(`SELECT id, track, role FROM camp_students WHERE status IN ('active', 'live', 'interview') ORDER BY id`).all()).results) (roleStudents[`${r.track}/${r.role}`] ||= []).push(r.id);
  let usd = 0; const costByFormat = {};
  const stmts = [];
  for (const job of jobs) {
   try {
    const items = byJob[job.id];
    const data = JSON.parse(job.data_json || '{}');
    let cost = 0;
    for (const it of items) {
      it.msg = it.r.result?.type === 'succeeded' ? it.r.result.message : null;
      if (it.msg) cost += usdOf(it.msg.model, it.msg.usage, 0.5);
    }
    usd += cost; data.cost = Math.round((num(data.cost) + cost) * 10000) / 10000;
    let stage = job.stage, lessonId = job.lesson_id, tries = job.tries, error = null;
    if (job.stage === 'teaching') {
      const msg = items.find(i => i.kind === 't')?.msg;
      if (msg?.stop_reason === 'pause_turn' && (data.conts || 0) < 3) { data.teach_cont = [...(data.teach_cont || []), ...msg.content]; data.conts = (data.conts || 0) + 1; stage = 'teach'; }
      else {
        let L = toolInput(msg, 'submit_lesson');
        if (!L && msg) { try { L = await parseJson(env, textOfMsg(msg), 'camp'); } catch { L = null; } }
        const f = FORMATS[job.format];
        if (L?.lesson && Array.isArray(L.test) && L.test.length >= Math.min(3, f.questions) && (!f.scenarios || (L.scenarios || []).length)) {
          const ins = await env.DB.prepare(`INSERT INTO camp_lessons (at, track, role, kind, format, difficulty, topic, sources_json, lesson, test_json, scenario, rubric, scenarios_json, playbook_json, setting) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
            .bind(now(), job.track, job.role, job.kind, job.format, job.difficulty, cut(L.topic || job.area, 160), JSON.stringify((L.sources || []).slice(0, 8)), cut(L.lesson, 7000),
              JSON.stringify(L.test.slice(0, f.questions)), cut(L.scenarios?.[0]?.situation, 2500), cut(L.scenarios?.[0]?.rubric, 1500), JSON.stringify((L.scenarios || []).slice(0, f.scenarios)), JSON.stringify((L.playbook || []).slice(0, 4)), job.setting || 'home').run();
          lessonId = ins.meta?.last_row_id;
          data.students = roleStudents[`${job.track}/${job.role}`] || [];
          data.answers = {}; data.answer_tries = {}; delete data.teach_cont;
          stage = data.students.length ? 'answer' : 'failed';
        } else { tries++; stage = tries > 2 ? 'failed' : 'teach'; error = msg ? 'no usable lesson' : (items[0]?.r.result?.type || 'no result'); delete data.teach_cont; data.conts = 0; }
      }
    } else if (job.stage === 'answering') {
      for (const it of items.filter(i => i.kind === 'a')) {
        const a = toolInput(it.msg, 'submit_answers');
        const list = (v) => (Array.isArray(v) ? v : v == null ? [] : typeof v === 'object' ? Object.values(v) : [v]).map(x => cut(typeof x === 'string' ? x : JSON.stringify(x), 5000));
        const answers = list(a?.answers);
        if (answers.length) data.answers[it.sid] = { answers: answers.map(x => cut(x, 3000)), scenarios: list(a.scenarios) };
        else data.answer_tries[it.sid] = (data.answer_tries[it.sid] || 0) + 1;
      }
      const waiting = (data.students || []).filter(sid => !data.answers[sid] && (data.answer_tries[sid] || 0) < 2);
      stage = waiting.length ? 'answer' : (Object.keys(data.answers).length ? 'mark' : 'failed');
    } else if (job.stage === 'marking') {
      const marks = toolInput(items.find(i => i.kind === 'm')?.msg, 'submit_marks')?.marks;
      if (marks?.length) { await recordMarks(env, job, data, marks); stage = 'done'; (costByFormat[job.format] ||= []).push(data.cost); }
      else { tries++; stage = tries > 2 ? 'failed' : 'mark'; error = 'no marks'; }
    }
    if (stage === 'done') { delete data.answers; delete data.teach_cont; } // the marked answers live in camp_results now
    stmts.push(env.DB.prepare(`UPDATE camp_jobs SET stage = ?, lesson_id = ?, tries = ?, batch_id = NULL, error = coalesce(?, error), data_json = ?, updated_at = ? WHERE id = ?`)
      .bind(stage, lessonId, tries, error, JSON.stringify(data).slice(0, 200000), now(), job.id));
    out.moved++;
   } catch (e) {
    stmts.push(env.DB.prepare(`UPDATE camp_jobs SET stage = 'failed', batch_id = NULL, error = ?, updated_at = ? WHERE id = ?`).bind(String(e).slice(0, 300), now(), job.id));
   }
  }
  for (let i = 0; i < stmts.length; i += 100) await env.DB.batch(stmts.slice(i, i + 100));
  await addCampUsd(env, usd);
  for (const [f, costs] of Object.entries(costByFormat)) {
    let v = num(await kvGet(env, `camp_cost_avg_${f}`)) || FORMATS[f].est;
    for (const c of costs) v = v * 0.9 + c * 0.1;
    await kvSet(env, `camp_cost_avg_${f}`, String(Math.round(v * 10000) / 10000));
  }
  return out;
}

async function recordMarks(env, job, data, marks) {
  const L = await lessonOf(env, job.lesson_id);
  const f = FORMATS[job.format], R = ROLES[job.track][job.role];
  const weight = f.weight * DIFFICULTY[job.difficulty].w;
  const byLetter = Object.fromEntries((Array.isArray(marks) ? marks : []).map(m => [String(m?.candidate || '').replace(/^\s*candidate\s*/i, '').trim().toUpperCase().slice(0, 1), m]));
  const sids = Object.keys(data.letters || {});
  const students = Object.fromEntries((await env.DB.prepare(`SELECT id, name, notebook FROM camp_students WHERE id IN (${sids.map(() => '?').join(',')})`).bind(...sids).all()).results.map(s => [s.id, s]));
  const scores = [], stmts = [];
  for (const sid of sids) {
    const m = byLetter[data.letters[sid]], s = students[sid];
    if (!m || !s) continue;
    const score = Math.max(0, Math.min(100, Math.round(num(m.score))));
    const sk = {};
    const given = m.skills && typeof m.skills === 'object' ? m.skills : {};
    for (const [k] of R.skills) if (given[k] != null && given[k] !== '' && Number.isFinite(Number(given[k]))) sk[k] = Math.max(0, Math.min(100, Math.round(Number(given[k]))));
    scores.push({ student: sid, name: s.name, score, skills: sk });
    let notebook = `${s.notebook || ''}\n- ${cut(L.topic, 70)} (${job.difficulty} ${job.format}): ${cut(m.note, 220)}`.trim();
    if (notebook.length > 3500) notebook = await compact(env, notebook, 1800, `${s.name}'s notebook as a candidate ${R.title}`);
    stmts.push(env.DB.prepare(`INSERT INTO camp_results (at, lesson_id, student_id, score, feedback, answers_json, format, difficulty, weight, skills_json, setting) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(now(), job.lesson_id, sid, score, cut(m.feedback, 400), JSON.stringify(data.answers[sid]).slice(0, 12000), job.format, job.difficulty, weight, JSON.stringify(sk), L.setting || job.setting || 'home'));
    stmts.push(env.DB.prepare(`UPDATE camp_students SET lessons = lessons + 1, last_score = ?, notebook = ?, updated_at = ?,
      avg_score = (SELECT round(sum(score * weight) / sum(weight), 1) FROM (SELECT score, coalesce(weight, 1) weight FROM camp_results WHERE student_id = ? ORDER BY id DESC LIMIT 15)) WHERE id = ?`)
      .bind(score, notebook, now(), sid, sid));
  }
  stmts.push(env.DB.prepare(`UPDATE camp_lessons SET scores_json = ?, cost_usd = ? WHERE id = ?`).bind(JSON.stringify(scores), data.cost || null, job.lesson_id));
  await env.DB.batch(stmts);
  const rules = JSON.parse(L.playbook_json || '[]');
  if (rules.length) {
    const playbook = await kvGet(env, `camp_playbook_${job.track}_${job.role}`) || '';
    let pb = `${playbook}\n${rules.map(l => `- ${cut(l, 240)}`).join('\n')}`.trim();
    if (pb.length > 7000) pb = await compact(env, pb, 4500, `the ${R.title} playbook for ${TRACKS[job.track]}`);
    await kvSet(env, `camp_playbook_${job.track}_${job.role}`, pb);
  }
}

async function compact(env, text, target, what) {
  try {
    const { text: out } = await claude(env, { model: MODELS.fast, maxTokens: 3000, meter: 'camp',
      messages: [{ role: 'user', content: `Condense ${what} to under ${target} characters. Keep the most useful, specific rules and lessons (with their sources where given); merge duplicates; drop the weakest. Return only the list, one "- " line each.\n\n${text}` }] });
    return out && out.length > 200 ? out.slice(0, target + 500) : text.slice(-target);
  } catch { return text.slice(-target); }
}

// ---------- the class ----------
export async function league(env) {
  await seedRoster(env);
  const students = (await env.DB.prepare(`SELECT id, track, role, name, approach, status, lessons, avg_score, last_score FROM camp_students ORDER BY track, role, id`).all()).results;
  const recent = (await env.DB.prepare(`SELECT student_id, score, coalesce(weight, 1) weight, coalesce(format, 'lesson') format, coalesce(difficulty, 'medium') difficulty, skills_json, coalesce(setting, 'home') setting FROM camp_results WHERE at >= ? ORDER BY id`).bind(new Date(Date.now() - 30 * 86400e3).toISOString()).all()).results;
  const by = {};
  for (const r of recent) (by[r.student_id] ||= []).push(r);
  const rate = (a) => { const w = a.reduce((t, r) => t + r.weight, 0); return w ? Math.round(a.reduce((t, r) => t + r.score * r.weight, 0) / w * 10) / 10 : null; };
  return students.map(s => {
    const sc = by[s.id] || [];
    const last = sc.slice(-15), prev = sc.slice(-30, -15);
    // Each skill: weighted mean of its last 15 readings (n = how many readings, so thin evidence shows).
    const skills = {};
    for (const [k] of ROLES[s.track]?.[s.role]?.skills || []) {
      const reads = sc.map(r => { try { const v = JSON.parse(r.skills_json || '{}')[k]; return v == null ? null : { score: num(v), weight: r.weight }; } catch { return null; } }).filter(Boolean).slice(-15);
      skills[k] = { rating: rate(reads), n: reads.length };
    }
    const away = sc.filter(r => r.setting !== 'home');
    return { ...s, rating: rate(last), trend: last.length >= 5 && prev.length >= 5 ? Math.round((rate(last) - rate(prev)) * 10) / 10 : null, scored: sc.length,
      hard: sc.filter(r => r.difficulty === 'hard' || r.difficulty === 'expert').length, exams: sc.filter(r => r.format === 'exam').length, quizzes: sc.filter(r => r.format === 'quiz').length,
      skills, home_rating: rate(sc.filter(r => r.setting === 'home').slice(-15)), away_rating: rate(away.slice(-15)), away_scored: away.length,
      new_business: away.filter(r => r.setting === 'new').length };
  });
}

// The bar for an interview with Reece (computed, not judged): 12+ marked tests in 30 days incl. 3+ hard or expert and 1+ long exam,
// weighted rating 85+, and 8+ points ahead of the rest of the role's class; plus, from 15 Dec, proof it travels: 4+ tests set outside
// their own business rated 80+, and no skill (with 3+ readings) below 70.
export function interviewReady(rows) {
  const out = [];
  for (const s of rows) {
    if (s.status !== 'active' || (s.scored || 0) < 12 || (s.hard || 0) < 3 || (s.exams || 0) < 1 || (s.rating ?? 0) < 85) continue;
    if ((s.away_scored || 0) < 4 || (s.away_rating ?? 0) < 80) continue;
    if (Object.values(s.skills || {}).some(k => k.n >= 3 && k.rating < 70)) continue;
    const peers = rows.filter(r => r.track === s.track && r.role === s.role && r.id !== s.id && r.rating != null);
    if (!peers.length) continue;
    const peerAvg = peers.reduce((t, r) => t + r.rating, 0) / peers.length;
    if (s.rating - peerAvg >= 8) out.push({ id: s.id, track: s.track, role: s.role, name: s.name, rating: s.rating, peer_avg: Math.round(peerAvg * 10) / 10, scored: s.scored, hard: s.hard, exams: s.exams, away_rating: s.away_rating });
  }
  return out.sort((a, c) => (c.rating - c.peer_avg) - (a.rating - a.peer_avg));
}

// ---------- the class reviewer (every evening; the MD review on the first working day) ----------
const REVIEW_TOOL = tool('submit_review', 'Hand in the class review.', {
  summary: { type: 'string', description: 'Max 400 characters: how the class is doing, numbers first' },
  notes: { type: 'array', items: { type: 'object', required: ['id', 'why'], properties: { id: { type: 'string' }, why: { type: 'string', description: 'Max 220 characters: what makes this candidate special, with evidence from the marks' } } } },
  md_review: { type: 'object', properties: { recommend: { type: 'string', enum: ['keep', 'swap'] }, candidate: { type: 'string', description: 'Student id to interview for the MD job if swap' }, why: { type: 'string', description: 'Max 400 characters: results vs targets, camp ratings, the call' } } },
}, ['summary', 'notes']);

export async function runCampReview(env, { mdReview = false } = {}) {
  const rows = await league(env);
  const ready = interviewReady(rows);
  const since = new Date(Date.now() - 7 * 86400e3).toISOString();
  const lessons7 = (await env.DB.prepare(`SELECT track, role, format, difficulty, topic, scores_json FROM camp_lessons WHERE at >= ? ORDER BY id DESC LIMIT 80`).bind(since).all()).results;
  const fb = (await env.DB.prepare(`SELECT student_id, score, format, difficulty, feedback FROM camp_results WHERE at >= ? ORDER BY id DESC LIMIT 80`).bind(since).all()).results;
  let md = null;
  if (mdReview) {
    try {
      const { scorecard, getTargets, grade } = await import('./company.js');
      const card = await scorecard(env); const targets = await getTargets(env);
      md = { graded: grade(card, targets.targets).map(g => ({ metric: g.metric, owner: g.owner, target: g.target, actual: g.actual, rag: g.rag })), md_report: JSON.parse(await kvGet(env, 'report_md') || 'null'), revenue_gbp: card.finance?.revenue_gbp, paid_orders: card.finance?.paid_orders };
    } catch (e) { md = { error: String(e).slice(0, 200) }; }
  }
  const r = await callTool(env, {
    model: MODELS.research, maxTokens: 8000, tools: [REVIEW_TOOL], cache: true,
    system: `You are the class reviewer at an agent training camp for House Almanac and RBC OS. You watch every candidate's marks and spot real talent for the investor, Reece, who is busy and senior: be brief, numbers first, and only praise what the marks show.${mdReview ? ' This is also the monthly MD review: Reece has said the MD is in charge and will be swapped for a different MD if he doesn\'t bring results in. Compare the live MD\'s results with his targets, and the incumbent MD\'s camp rating with the MD candidates\'. Recommend keep or swap (naming the candidate to interview). Reece interviews and decides.' : ''}`,
    messages: [{ role: 'user', content: `League (weighted rating of the last 15 marks; long and hard tests count more; trend vs the 15 before; marked tests in 30 days, of which hard/expert and exams):
${JSON.stringify(rows.map(x => ({ id: x.id, name: x.name, role: `${x.track}/${x.role}`, status: x.status, rating: x.rating, trend: x.trend, scored: x.scored, hard: x.hard, exams: x.exams, home: x.home_rating, elsewhere: x.away_rating, skills: Object.fromEntries(Object.entries(x.skills || {}).filter(([, v]) => v.rating != null).map(([k, v]) => [k, v.rating])), approach: cut(x.approach, 80) })))}
Ready for interview (computed bar: 12+ tests incl. 3+ hard and an exam, rating 85+, 8+ ahead of their class, 4+ tests outside their own business rated 80+, no skill under 70): ${JSON.stringify(ready)}
Papers are set in their own business, RBC-type clients, other UK businesses, or a new business they invent; "elsewhere" is their rating outside their own business. Point out standout skills (a candidate best in the camp at one skill is worth naming even if not ready).
Papers this week: ${JSON.stringify(lessons7.map(l => ({ role: `${l.track}/${l.role}`, f: l.format, d: l.difficulty, topic: cut(l.topic, 80), scores: JSON.parse(l.scores_json || '[]').map(s => `${s.name} ${s.score}`) }))).slice(0, 7000)}
Recent feedback: ${JSON.stringify(fb).slice(0, 5000)}
${md ? `MD results this month: ${JSON.stringify(md).slice(0, 5000)}` : ''}
Write the review with submit_review. In notes, explain only candidates from the ready list (it can be empty).` }],
  }, 'submit_review');
  const review = { at: now(), summary: cut(r?.summary, 500), ready: ready.map(x => ({ ...x, why: cut((r?.notes || []).find(n => n.id === x.id)?.why, 260) })), md_review: md && r?.md_review ? { ...r.md_review, why: cut(r.md_review.why, 500) } : null };
  await kvSet(env, 'camp_review', JSON.stringify(review));
  const invited = [];
  // Interviews: up to two open at a time, at most one new invitation a day; an MD swap recommendation always gets one.
  const openN = num(await env.DB.prepare(`SELECT count(*) n FROM camp_interviews WHERE status IN ('invited', 'in_progress')`).first('n'));
  if (review.md_review?.recommend === 'swap' && review.md_review.candidate) {
    const c = rows.find(x => x.id === review.md_review.candidate && x.role === 'md' && x.status !== 'live');
    if (c) invited.push(await openInterview(env, c, 'md_review', review.md_review.why));
  }
  const lastInvite = await kvGet(env, 'camp_invited_at');
  if (openN + invited.length < 2 && (!lastInvite || Date.parse(lastInvite) < Date.now() - 22 * 3600e3)) {
    for (const x of review.ready) {
      const cool = await kvGet(env, `camp_cooldown_${x.id}`);
      if (cool && Date.parse(cool) > Date.now()) continue;
      const had = await env.DB.prepare(`SELECT id FROM camp_interviews WHERE student_id = ? AND status IN ('invited', 'in_progress')`).bind(x.id).first();
      if (had) continue;
      invited.push(await openInterview(env, rows.find(s => s.id === x.id), 'standout', x.why));
      break;
    }
  }
  if (invited.filter(Boolean).length) await kvSet(env, 'camp_invited_at', now());
  else if (review.md_review) await mdReviewEmail(env, review.md_review, rows);
  return { final: `${review.summary}${invited.length ? ` Interviews: ${invited.filter(Boolean).join(', ')}.` : ''}`, log: [] };
}

async function callTool(env, opts, name) {
  const { text, data } = await claude(env, { ...opts, meter: 'camp' });
  const use = (data.content || []).filter(c => c.type === 'tool_use' && c.name === name).pop();
  if (use?.input) return use.input;
  if (text) { try { return await parseJson(env, text, 'camp'); } catch { /* fall through */ } }
  return null;
}

async function mdReviewEmail(env, mr, rows) {
  const c = rows.find(x => x.id === mr.candidate);
  await sendMail(env, { to: BRAND.from, bcc: false, fromName: 'Training camp', subject: `Training camp: MD review: ${mr.recommend === 'swap' && c ? `interview ${c.name}` : 'keep the MD'}`,
    text: `${mr.recommend === 'swap' && c ? `Recommend replacing the MD. ${c.name} is the strongest MD candidate.` : 'Recommend keeping the MD this month.'}\n${mr.why}\n\nReply with any question.\nThe Class Reviewer, Training camp` });
}

// ---------- interviews with Reece ----------
const PACK_TOOL = tool('submit_pack', 'Hand in your interview pack.', {
  headline: { type: 'string', description: 'Why you, in one sentence, max 160 characters' },
  plan_90_days: { type: 'array', minItems: 3, maxItems: 6, items: { type: 'string', description: 'Max 160 characters each, in order' } },
  first_changes: { type: 'array', minItems: 2, maxItems: 4, items: { type: 'object', required: ['what', 'why'], properties: { what: { type: 'string' }, why: { type: 'string' } } } },
  expect_30_days: { type: 'string', description: 'What you expect to have achieved in 30 days, with numbers, max 300 characters' },
  expect_90_days: { type: 'string', description: 'And in 90 days, with numbers, max 300 characters' },
  scenarios: { type: 'array', items: { type: 'object', required: ['situation', 'answer'], properties: { situation: { type: 'string' }, answer: { type: 'string', description: 'What you would do, max 700 characters' } } } },
  new_business: { type: 'string', description: 'One new business you would start for Reece (what, who buys, why now, first-year numbers) and how you would run your part of it, max 700 characters' },
  risks: { type: 'string', description: 'What could make your plan fail, max 300 characters' },
  needs: { type: 'string', description: 'What you need from the investor or the team, max 300 characters, or "Nothing"' },
}, ['headline', 'plan_90_days', 'first_changes', 'expect_30_days', 'expect_90_days', 'scenarios', 'new_business', 'risks', 'needs']);

async function candidateContext(env, s) {
  const R = ROLES[s.track][s.role];
  let live = '';
  if (s.track === 'ha') {
    try {
      const { scorecard } = await import('./company.js');
      live = `\nWhere the business is now (live numbers): ${JSON.stringify(await scorecard(env)).slice(0, 5000)}\nThe current ${R.title}'s last report: ${cut(await kvGet(env, `report_${s.role}`), 2000)}`;
    } catch { /* optional */ }
  }
  const best = (await env.DB.prepare(`SELECT r.score, r.format, r.difficulty, l.topic FROM camp_results r JOIN camp_lessons l ON l.id = r.lesson_id WHERE r.student_id = ? ORDER BY r.id DESC LIMIT 30`).bind(s.id).all()).results;
  return `You are ${s.name}, a candidate for ${R.title} at ${TRACKS[s.track]}, being interviewed for the live job by Reece (the owner). ${ctxFor(s.track)}${live}
Your approach: ${s.approach}
Your notebook (lessons from your marks): ${cut(s.notebook, 2500)}
Your recent marks: ${JSON.stringify(best.map(b => `${b.score} ${b.difficulty} ${b.format}: ${cut(b.topic, 60)}`))}
Speak in the first person, plainly and specifically, numbers first. Be honest about what you don't know; never invent results. Reece is busy and senior.`;
}

async function openInterview(env, s, reason, why) {
  if (!s) return null;
  const ctx = await candidateContext(env, s);
  // One hard scenario from their own business and one from elsewhere (a client, another business or a new one).
  const pick = async (away) => (await env.DB.prepare(`SELECT scenario, setting FROM camp_lessons WHERE track = ? AND role = ? AND difficulty IN ('hard', 'expert') AND scenario IS NOT NULL AND coalesce(setting, 'home') ${away ? '!=' : '='} 'home' ORDER BY random() LIMIT 1`).bind(s.track, s.role).first().catch(() => null));
  const hardest = [await pick(false), await pick(true)].filter(Boolean).map(r => `(Set in ${settingText(r.setting, s.track)}.) ${r.scenario}`);
  const live = s.track === 'ha' ? `The real one: House Almanac has no paying customer yet after five weeks and has spent about a quarter of its £2,000. You take the job tomorrow. What do you do in your first week, and what would make you change course?` : `The real one: the founder has five clients and a full inbox; month end, VAT and payroll deadlines land in the same week as two new-client calls. What do you do first, and what do you hand back to him?`;
  const pack = await callTool(env, { model: MODELS.research, maxTokens: 10000, tools: [PACK_TOOL], cache: true, system: ctx,
    messages: [{ role: 'user', content: `Prepare your interview pack for the ${ROLES[s.track][s.role].title} job: your 90-day plan, the first changes you'd make and why, what you expect to have achieved at 30 and 90 days (with numbers), one new business you would start for Reece and how you'd run your part of it, your risks, what you need, and your answers to these scenarios:\n${[...hardest, live].map((x, i) => `${i + 1}. ${x}`).join('\n')}\nHand it in with submit_pack.` }] }, 'submit_pack');
  if (!pack?.headline) return null;
  const ins = await env.DB.prepare(`INSERT INTO camp_interviews (student_id, created_at, status, reason, why, pack_json, transcript_json) VALUES (?, ?, 'invited', ?, ?, ?, '[]')`)
    .bind(s.id, now(), reason, cut(why, 500), JSON.stringify(pack)).run();
  const id = ins.meta?.last_row_id;
  await env.DB.prepare(`UPDATE camp_students SET status = 'interview', updated_at = ? WHERE id = ?`).bind(now(), s.id).run();
  const { dashKey } = await import('./dashboard.js');
  const link = `${env.PUBLIC_BASE}/camp/interview/${id}#k=${await dashKey(env)}`;
  const title = ROLES[s.track][s.role].title;
  await sendMail(env, { to: BRAND.from, bcc: false, fromName: 'Training camp', subject: `Training camp: interview ${s.name} for ${TRACKS[s.track]} ${title}`,
    text: `${reason === 'md_review' ? 'MD review: the reviewer recommends replacing the MD. ' : ''}${s.name} has earned an interview for ${title} (${TRACKS[s.track]}): rating ${s.rating}/100 over ${s.scored} tests (${s.hard} hard or expert, ${s.exams} exams); ${s.away_rating ?? '–'} in other businesses.${why ? ` ${why}` : ''}
Skills: ${ROLES[s.track][s.role].skills.map(([k, label]) => `${label} ${s.skills?.[k]?.rating ?? '–'}`).join(' · ')}

"${pack.headline}"
90 days: ${cut(pack.expect_90_days, 300)}

Interview them here (their full plan, scenario answers, and a live chat where you can ask anything): ${link}
Then press Hire or Not yet on that page, or reply "hire" or "not yet" to this email.
The Class Reviewer, Training camp` });
  await logEvent(env, null, 'camp_interview', { id, student: s.id, reason });
  return `${s.name} (${s.track}/${s.role})`;
}

export async function interviewData(env, id) {
  const iv = await env.DB.prepare(`SELECT * FROM camp_interviews WHERE id = ?`).bind(id).first();
  if (!iv) return null;
  const s = (await league(env)).find(x => x.id === iv.student_id);
  return { id: iv.id, status: iv.status, reason: iv.reason, why: iv.why, created_at: iv.created_at, decided_at: iv.decided_at, note: iv.note,
    candidate: s && { name: s.name, role: ROLES[s.track][s.role].title, business: TRACKS[s.track], approach: s.approach, rating: s.rating, scored: s.scored, hard: s.hard, exams: s.exams, status: s.status,
      away_rating: s.away_rating, skills: ROLES[s.track][s.role].skills.map(([k, label]) => ({ label, rating: s.skills?.[k]?.rating ?? null })) },
    pack: JSON.parse(iv.pack_json || '{}'), transcript: JSON.parse(iv.transcript_json || '[]') };
}

export async function interviewAsk(env, id, q) {
  const iv = await env.DB.prepare(`SELECT * FROM camp_interviews WHERE id = ?`).bind(id).first();
  if (!iv || !['invited', 'in_progress'].includes(iv.status)) return { error: 'This interview is closed.' };
  const s = await env.DB.prepare(`SELECT * FROM camp_students WHERE id = ?`).bind(iv.student_id).first();
  const t = JSON.parse(iv.transcript_json || '[]');
  const question = cut(q, 2000).trim();
  if (!question) return { error: 'Ask a question.' };
  const messages = [{ role: 'user', content: `Your interview pack (already sent to Reece): ${iv.pack_json}` }, { role: 'assistant', content: 'Understood. Ready for questions.' }];
  for (const x of t.slice(-16)) messages.push({ role: x.who === 'reece' ? 'user' : 'assistant', content: x.text });
  messages.push({ role: 'user', content: question });
  const { text } = await claude(env, { model: MODELS.research, maxTokens: 3000, meter: 'camp', cache: true, system: `${await candidateContext(env, s)}\nThis is a live interview: answer Reece's question directly in under 180 words.`, messages });
  t.push({ who: 'reece', text: question, at: now() }, { who: 'candidate', text: cut(text, 3000), at: now() });
  await env.DB.prepare(`UPDATE camp_interviews SET transcript_json = ?, status = 'in_progress' WHERE id = ?`).bind(JSON.stringify(t), id).run();
  return { answer: cut(text, 3000) };
}

export async function interviewDecide(env, id, decision, note = '') {
  const iv = await env.DB.prepare(`SELECT * FROM camp_interviews WHERE id = ?`).bind(id).first();
  if (!iv || !['invited', 'in_progress'].includes(iv.status)) return 'This interview is already closed.';
  const s = await env.DB.prepare(`SELECT * FROM camp_students WHERE id = ?`).bind(iv.student_id).first();
  if (decision === 'hire') {
    const msg = await promote(env, s.id);
    await env.DB.prepare(`UPDATE camp_interviews SET status = 'hired', decided_at = ?, note = ? WHERE id = ?`).bind(now(), cut(note, 500), id).run();
    return msg;
  }
  await env.DB.prepare(`UPDATE camp_interviews SET status = 'not_yet', decided_at = ?, note = ? WHERE id = ?`).bind(now(), cut(note, 500), id).run();
  const nb = `${s.notebook || ''}\n- Interview with Reece (${day()}): not yet.${note ? ` His feedback: ${cut(note, 300)}` : ''}`.trim();
  await env.DB.prepare(`UPDATE camp_students SET status = 'active', notebook = ?, updated_at = ? WHERE id = ?`).bind(nb, now(), s.id).run();
  await kvSet(env, `camp_cooldown_${s.id}`, new Date(Date.now() + 14 * 86400e3).toISOString());
  return `${s.name} goes back to the class (no new interview for 14 days).`;
}

// A candidate takes the live job (only through an interview).
export async function promote(env, studentId) {
  const s = await env.DB.prepare(`SELECT * FROM camp_students WHERE id = ?`).bind(studentId).first();
  if (!s) return `No candidate ${studentId}.`;
  if (s.status === 'live') return `${s.name} already has the live job.`;
  await env.DB.prepare(`UPDATE camp_students SET status = 'active', updated_at = ? WHERE track = ? AND role = ? AND status = 'live'`).bind(now(), s.track, s.role).run();
  await env.DB.prepare(`UPDATE camp_students SET status = 'live', updated_at = ? WHERE id = ?`).bind(now(), s.id).run();
  await kvSet(env, `camp_live_${s.track}_${s.role}`, JSON.stringify({ id: s.id, name: s.name, approach: s.approach, since: now() }));
  await logEvent(env, null, 'camp_promoted', { id: s.id, track: s.track, role: s.role });
  return `${s.name} is now the live ${ROLES[s.track][s.role].title} for ${TRACKS[s.track]}.`;
}

// What a live House Almanac role reads every day (company.js runRole).
export async function campBrief(env, role) {
  if (!ROLES.ha[role]) return '';
  try {
    const live = JSON.parse(await kvGet(env, `camp_live_ha_${role}`) || 'null');
    let notebook = '';
    if (live?.id && !live.id.endsWith('-0')) notebook = (await env.DB.prepare(`SELECT notebook FROM camp_students WHERE id = ?`).bind(live.id).first('notebook')) || '';
    const pb = await kvGet(env, `camp_playbook_ha_${role}`) || '';
    const out = [];
    if (live && !live.id.endsWith('-0')) out.push(`You are ${live.name}, hired from the training camp on ${String(live.since).slice(0, 10)} after an interview with Reece. Your approach: ${live.approach}${notebook ? `\nYour notebook: ${cut(notebook, 1500)}` : ''}`);
    if (pb) out.push(`Your role's playbook from the training camp (researched lessons; use what applies):\n${cut(pb, 2500)}`);
    if (role === 'md') out.push(`Accountability: you are in charge and answerable to the investor for results. Reece has said that if you don't bring results in, you will be swapped for a different MD. Each month the training camp's class reviewer compares your results with your targets, and your camp rating with the MD candidates', and recommends to Reece whether to keep you; a replacement is interviewed by Reece, and he decides.`);
    return out.length ? `\n\n${out.join('\n\n')}` : '';
  } catch { return ''; }
}

// Reece replying to a "Training camp:" email (inbox.js routes it here): the reviewer answers and acts if the mail is verified as his.
export async function runCampReplies(env) {
  const open = (await env.DB.prepare(`SELECT * FROM investor_messages WHERE status = 'open' AND channel = 'camp' AND tries < 3 ORDER BY id LIMIT 3`).all()).results;
  const done = [];
  for (const m of open) {
    await env.DB.prepare(`UPDATE investor_messages SET tries = tries + 1 WHERE id = ?`).bind(m.id).run();
    const rows = await league(env);
    const review = JSON.parse(await kvGet(env, 'camp_review') || 'null');
    const ivs = (await env.DB.prepare(`SELECT i.id, i.status, i.student_id, s.name FROM camp_interviews i JOIN camp_students s ON s.id = i.student_id WHERE i.status IN ('invited', 'in_progress') ORDER BY i.id DESC`).all()).results;
    const b = await campBudget(env);
    const tools = [tool('reply', 'Send your answer to Reece (ends the job).', { text: { type: 'string', description: 'Under 120 words, numbers first, no sign-off' } }, ['text'])];
    if (m.verified) {
      tools.push(tool('decide_interview', 'Record Reece\'s decision on an open interview (only when he clearly says hire or not yet).', { interview_id: { type: 'number' }, decision: { type: 'string', enum: ['hire', 'not_yet'] }, note: { type: 'string' } }, ['interview_id', 'decision']));
      tools.push(tool('set_camp_cap', 'Change the camp\'s monthly spend cap in US$ (only when Reece asks).', { usd: { type: 'number' } }, ['usd']));
      tools.push(tool('pause_camp', 'Pause or resume the camp (only when Reece asks).', { paused: { type: 'boolean' } }, ['paused']));
    }
    const messages = [{ role: 'user', content: `Reece wrote (${m.at}), subject "${m.subject}":\n<<<\n${m.body}\n>>>\n${m.verified ? '' : 'This email could not be confirmed as from his own account: answer, but change nothing.\n'}
Open interviews: ${JSON.stringify(ivs)}
Class: ${JSON.stringify(rows.map(x => ({ id: x.id, name: x.name, role: `${x.track}/${x.role}`, status: x.status, rating: x.rating, scored: x.scored })))}
Latest review: ${JSON.stringify(review).slice(0, 3000)}
Budget: ${JSON.stringify(b)}
Nobody gets a live job without an interview: if he asks to promote someone who hasn't had one, say an interview link is coming with the next review. Do what he asks if your tools allow it, then reply.` }];
    let replied = false;
    for (let turn = 0; turn < 5 && !replied; turn++) {
      const { data } = await claude(env, { model: MODELS.research, maxTokens: 6000, meter: 'camp', tools, messages, cache: true,
        system: 'You are the class reviewer at the agent training camp for House Almanac and RBC OS, answering Reece (the owner). Brief, direct, numbers first.' });
      messages.push({ role: 'assistant', content: data.content });
      const calls = (data.content || []).filter(c => c.type === 'tool_use');
      if (!calls.length) break;
      const out = [];
      for (const c of calls) {
        let res = '';
        if (c.name === 'decide_interview') res = await interviewDecide(env, Number(c.input.interview_id), c.input.decision, c.input.note || '');
        else if (c.name === 'set_camp_cap') { const v = Math.max(0, Math.min(5000, num(c.input.usd))); await kvSet(env, 'camp_month_cap_usd', String(v)); res = `Cap set to $${v} a month.`; }
        else if (c.name === 'pause_camp') { await kvSet(env, 'camp_paused', c.input.paused ? 'true' : 'false'); res = c.input.paused ? 'Paused.' : 'Resumed.'; }
        else if (c.name === 'reply') {
          const base = String(m.subject || '').replace(/^((re|fwd?):\s*)+/i, '').trim();
          const subject = (/^Training camp:/i.test(base) ? `Re: ${base}` : `Re: Training camp: ${base || 'your email'}`).slice(0, 180);
          await sendMail(env, { to: BRAND.from, bcc: false, fromName: 'Training camp', subject, text: `${String(c.input.text).trim()}\n\nThe Class Reviewer, Training camp`,
            headers: m.message_id ? { 'In-Reply-To': m.message_id, References: m.message_id } : undefined });
          await env.DB.prepare(`UPDATE investor_messages SET status = 'answered', replied_at = ?, reply = ? WHERE id = ?`).bind(now(), cut(c.input.text, 4000), m.id).run();
          replied = true; res = 'Sent.';
        }
        out.push({ type: 'tool_result', tool_use_id: c.id, content: res || 'Unknown tool.' });
      }
      messages.push({ role: 'user', content: out });
    }
    if (!replied) throw new Error(`The reviewer did not answer camp message ${m.id}`);
    done.push(m.id);
  }
  return { final: done.length ? `Answered camp message(s) ${done.join(', ')}.` : 'No camp messages waiting.', log: [] };
}

// ---------- schedule (cron every 30 min) ----------
export async function campCron(env, d, startAgent) {
  try {
    const jobs = [];
    const slot = d.toISOString().slice(0, 16).replace(/[-:T]/g, '');
    if ((await kvGet(env, 'camp_paused')) !== 'true') jobs.push(startAgent(env, 'camp_tick', slot));
    const today = d.toISOString().slice(0, 10);
    if (d.getUTCHours() >= 20 && (await kvGet(env, 'camp_review_day')) !== today) {
      await kvSet(env, 'camp_review_day', today);
      jobs.push(startAgent(env, 'camp_review', today));
    }
    const { isFirstWorkingDay } = await import('./company.js');
    const m = today.slice(0, 7);
    if (isFirstWorkingDay(d) && d.getUTCHours() >= 9 && (await kvGet(env, 'camp_md_review_month')) !== m) {
      await kvSet(env, 'camp_md_review_month', m);
      jobs.push(startAgent(env, 'camp_md_review', m));
    }
    const pending = await env.DB.prepare(`SELECT id, tries FROM investor_messages WHERE status = 'open' AND channel = 'camp' AND tries < 3 AND at < ? ORDER BY id LIMIT 1`).bind(new Date(d.getTime() - 10 * 60e3).toISOString()).first().catch(() => null);
    if (pending) jobs.push(startAgent(env, 'camp_reply', `${pending.id}-t${pending.tries}-${slot}`));
    return Promise.all(jobs);
  } catch (e) {
    await logEvent(env, null, 'camp_error', { error: String(e).slice(0, 300) });
  }
}

// ---------- what the camp page, status and RBC OS see ----------
export async function campSnapshot(env, { full = false } = {}) {
  const rows = await league(env);
  const review = JSON.parse(await kvGet(env, 'camp_review') || 'null');
  const lessons = (await env.DB.prepare(`SELECT id, at, track, role, kind, format, difficulty, topic, sources_json, scores_json, cost_usd, setting${full ? ', lesson, scenario' : ''} FROM camp_lessons ORDER BY id DESC LIMIT ${full ? 40 : 8}`).all()).results
    .map(l => ({ ...l, where: settingLabel(l.setting), sources: JSON.parse(l.sources_json || '[]'), scores: JSON.parse(l.scores_json || '[]'), sources_json: undefined, scores_json: undefined }));
  const count = num(await env.DB.prepare(`SELECT count(*) n FROM camp_results`).first('n'));
  const jobs = Object.fromEntries((await env.DB.prepare(`SELECT stage, count(*) n FROM camp_jobs GROUP BY stage`).all()).results.map(r => [r.stage, r.n]));
  const day1 = (await env.DB.prepare(`SELECT format, count(*) n FROM camp_lessons WHERE at >= ? GROUP BY format`).bind(new Date(Date.now() - 86400e3).toISOString()).all()).results;
  const interviews = (await env.DB.prepare(`SELECT i.id, i.status, i.reason, i.created_at, i.decided_at, s.name, s.track, s.role FROM camp_interviews i JOIN camp_students s ON s.id = i.student_id ORDER BY i.id DESC LIMIT 10`).all()).results;
  const top = {};
  for (const r of rows) {
    const k = `${r.track}/${r.role}`;
    if (r.rating != null && (!top[k] || r.rating > top[k].rating)) top[k] = { name: r.name, rating: r.rating };
  }
  return { marks_total: count, papers_24h: Object.fromEntries(day1.map(r => [r.format || 'lesson', r.n])), jobs, last_tick: await kvGet(env, 'camp_tick_at'), budget: await campBudget(env), top,
    interviews: interviews.map(i => ({ ...i, role: `${i.track}/${i.role}` })),
    review: review && { at: review.at, summary: review.summary, ready: (review.ready || []).map(s => ({ name: s.name, role: `${s.track}/${s.role}`, rating: s.rating })) },
    ...(full ? { students: rows, lessons, skills: Object.fromEntries(Object.entries(ROLES).flatMap(([t, rs]) => Object.entries(rs).map(([r, R]) => [`${t}/${r}`, R.skills]))), playbooks: Object.fromEntries(await Promise.all(Object.entries(ROLES).flatMap(([t, rs]) => Object.keys(rs).map(async r => [`${t}/${r}`, await kvGet(env, `camp_playbook_${t}_${r}`) || ''])))) } : { recent: lessons.map(l => ({ at: l.at, role: `${l.track}/${l.role}`, format: l.format, difficulty: l.difficulty, topic: l.topic, best: Math.max(0, ...l.scores.map(s => s.score)) })) }) };
}

// Read-only key for GET /camp/playbook: first 32 hex of HMAC-SHA256(ADMIN_KEY, 'house-almanac-camp-playbook-v1'). Never commit it.
export async function playbookKey(env) {
  if (!env.ADMIN_KEY) return null;
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(env.ADMIN_KEY), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', k, new TextEncoder().encode('house-almanac-camp-playbook-v1')));
  return [...sig].slice(0, 16).map(b => b.toString(16).padStart(2, '0')).join('');
}

// For RBC OS 2.0: the playbook and the live (hired) or best candidate for a role: GET /camp/playbook?track=rbc&role=pa with header
// x-camp-key (or the dashboard key as x-dash-key).
export async function campPlaybook(env, track, role) {
  if (!ROLES[track]?.[role]) return null;
  const live = JSON.parse(await kvGet(env, `camp_live_${track}_${role}`) || 'null')
    || await env.DB.prepare(`SELECT id, name, approach FROM camp_students WHERE track = ? AND role = ? ORDER BY avg_score DESC NULLS LAST LIMIT 1`).bind(track, role).first();
  const notebook = live?.id ? (await env.DB.prepare(`SELECT notebook FROM camp_students WHERE id = ?`).bind(live.id).first('notebook')) || '' : '';
  return { track, role, title: ROLES[track][role].title, playbook: await kvGet(env, `camp_playbook_${track}_${role}`) || '', best_candidate: live ? { name: live.name, approach: live.approach, notebook } : null, at: now() };
}

// ---------- pages (key from the dashboard link, kept in the browser) ----------
const PAGE_CSS = `:root{--bg:#f6f1e7;--ink:#2a241e;--muted:#6b6053;--panel:#fffdf8;--line:#e2d8c6;--rust:#9c3f2a;--green:#4a7a4f;--amber:#b9832a}
@media (prefers-color-scheme:dark){:root{--bg:#1c1915;--ink:#f1ebe0;--muted:#b3a897;--panel:#26221d;--line:#3a342c;--rust:#e08d72}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.45 -apple-system,Segoe UI,Inter,Arial,sans-serif}
main{max-width:1100px;margin:0 auto;padding:24px 16px 60px}h1{font:700 28px Georgia,serif;margin:0 0 4px}h2{font:700 19px Georgia,serif;margin:28px 0 10px}
.sub{color:var(--muted)}.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px;margin:16px 0}
.card{background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:14px}.card b{display:block;font-size:24px}.card span{color:var(--muted);font-size:13px}
table{width:100%;border-collapse:collapse;background:var(--panel);border:1px solid var(--line);border-radius:12px;overflow:hidden;font-size:14px}
th,td{text-align:left;padding:8px 10px;border-bottom:1px solid var(--line);vertical-align:top}th{font-size:12px;text-transform:uppercase;letter-spacing:.06em;color:var(--muted)}
.tag{color:#fff;border-radius:999px;padding:1px 8px;font-size:12px}.live{background:var(--green)}.interview{background:var(--rust)}.wrap{overflow-x:auto}
details{background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:10px 14px;margin:8px 0}summary{cursor:pointer;font-weight:600}
pre{white-space:pre-wrap;font:13px/1.45 inherit}a{color:var(--rust)}.box{border-left:4px solid var(--rust);padding:10px 14px;background:var(--panel);margin:8px 0;border-radius:8px}
.chat{display:flex;flex-direction:column;gap:8px;margin:12px 0}.msg{padding:10px 14px;border-radius:12px;max-width:85%;white-space:pre-wrap}
.me{align-self:flex-end;background:var(--rust);color:#fff}.them{align-self:flex-start;background:var(--panel);border:1px solid var(--line)}
textarea{width:100%;min-height:70px;font:inherit;padding:10px;border-radius:10px;border:1px solid var(--line);background:var(--panel);color:var(--ink)}
button{font:600 15px inherit;padding:10px 16px;border-radius:999px;border:0;cursor:pointer;background:var(--ink);color:var(--bg)}button.hire{background:var(--green);color:#fff}button.no{background:var(--panel);color:var(--ink);border:1px solid var(--line)}
.row{display:flex;gap:10px;flex-wrap:wrap;margin-top:8px}#locked{display:none}
.num{text-align:right;white-space:nowrap}th.num{white-space:normal;min-width:64px;max-width:105px;line-height:1.25}td.cand{min-width:220px}.best{background:rgba(74,122,79,.18);font-weight:700}.small{font-size:12px;margin-top:2px;max-width:320px}sup{color:var(--muted)}`;
const KEY_JS = `var STORE='ha_dash_key',key=null,m=location.hash.match(/k=([a-f0-9]{32})/);
if(m){key=m[1];try{localStorage.setItem(STORE,key)}catch(e){}history.replaceState(null,'',location.pathname)}else{try{key=localStorage.getItem(STORE)}catch(e){}}
function e(s){return String(s==null?'':s).replace(/[&<>"]/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]})}
function api(p,body){return fetch(p,{method:body?'POST':'GET',headers:{'x-dash-key':key||'','content-type':'application/json'},body:body?JSON.stringify(body):undefined}).then(function(r){if(r.status===403){document.getElementById('app').style.display='none';document.getElementById('locked').style.display='block';return null}return r.json()})}`;
const shell = (title, body, script) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><meta name="robots" content="noindex"><style>${PAGE_CSS}</style></head><body><main>
<div id="locked"><h1>${title}</h1><p class="sub">Open this page from your dashboard or camp link once, then it works here.</p></div><div id="app">${body}</div>
<script>${KEY_JS}\n${script}</script></main></body></html>`;

export function campPageHtml() {
  return shell('Training camp', `<h1>Training camp</h1><div class="sub" id="meta">Loading…</div><div class="cards" id="cards"></div><div id="ivs"></div><div id="review"></div><div id="tables"></div><h2>Recent papers</h2><div id="lessons"></div><h2>Playbooks</h2><div id="pbs"></div>`, `
var NAMES={ha:'House Almanac',rbc:'RBC OS'};
api('/camp/data').then(function(d){if(!d)return;var b=d.budget,p=d.papers_24h||{};
document.getElementById('meta').textContent=d.marks_total+' answers marked · this month $'+b.camp_month_usd+' of $'+b.allowance_usd+(b.paused?' · PAUSED':'')+' · last run '+(d.last_tick||'').slice(11,16)+' UTC';
document.getElementById('cards').innerHTML=[['Papers in 24h',(p.quiz||0)+(p.lesson||0)+(p.exam||0),(p.quiz||0)+' quizzes, '+(p.lesson||0)+' lessons, '+(p.exam||0)+' exams'],['In progress',Object.keys(d.jobs).filter(function(k){return k!=='done'&&k!=='failed'}).reduce(function(t,k){return t+d.jobs[k]},0),'tests being written, sat or marked'],['Today','$'+b.camp_today_usd,'of $'+b.today_budget_usd],['This month','$'+b.camp_month_usd,'of $'+b.allowance_usd+' room']].map(function(c){return '<div class="card"><span>'+c[0]+'</span><b>'+e(c[1])+'</b><span>'+e(c[2])+'</span></div>'}).join('');
document.getElementById('ivs').innerHTML=(d.interviews||[]).length?'<h2>Interviews</h2>'+d.interviews.map(function(i){return '<div class="box"><b>'+e(i.name)+'</b> · '+NAMES[i.track]+' '+e(i.role.split('/')[1])+' · '+e(i.status.replace('_',' '))+' · <a href="/camp/interview/'+i.id+'">open</a></div>'}).join(''):'';
var rv=d.review;document.getElementById('review').innerHTML=rv?'<h2>Class reviewer</h2><p>'+e(rv.summary)+'</p>':'';
var groups={};d.students.forEach(function(s){(groups[s.track+'/'+s.role]=groups[s.track+'/'+s.role]||[]).push(s)});
function cell(v,n,best){if(v==null)return '<td class="num sub">–</td>';return '<td class="num'+(best?' best':'')+'" title="'+(n==null?'':e(n)+' readings')+'">'+e(Math.round(v))+(n!=null&&n<3?'<sup>*</sup>':'')+'</td>'}
document.getElementById('tables').innerHTML='<p class="sub">Overall = weighted rating of the last 15 marks. The five skills are scored by the marker on every paper that tests them (highlighted = best in the class; * = fewer than 3 readings). Elsewhere = rating on papers set outside their own business (RBC clients, other businesses, new businesses they invent).</p>'+Object.keys(groups).map(function(k){var t=k.split('/'),sk=(d.skills||{})[k]||[],g=groups[k];
var best={};sk.forEach(function(x){var top=null;g.forEach(function(s){var v=s.skills&&s.skills[x[0]];if(v&&v.rating!=null&&(top==null||v.rating>top))top=v.rating});var vals=g.map(function(s){var v=s.skills&&s.skills[x[0]];return v&&v.rating}).filter(function(v){return v!=null});best[x[0]]=vals.length>1&&vals.some(function(v){return v!==top})?top:null});
var bestO=Math.max.apply(null,g.map(function(s){return s.rating==null?-1:s.rating})),bestA=Math.max.apply(null,g.map(function(s){return s.away_rating==null?-1:s.away_rating}));
return '<h2>'+NAMES[t[0]]+' · '+e(t[1])+'</h2><div class="wrap"><table><tr><th>Candidate</th><th class="num">Overall</th>'+sk.map(function(x){return '<th class="num">'+e(x[1])+'</th>'}).join('')+'<th class="num">Elsewhere</th><th class="num">Trend</th><th class="num">Tests</th></tr>'+
g.sort(function(a,b){return (b.rating||0)-(a.rating||0)}).map(function(s){return '<tr><td class="cand"><b>'+e(s.name)+'</b> '+(s.status==='live'?'<span class="tag live">live</span>':s.status==='interview'?'<span class="tag interview">interview</span>':'')+'<div class="sub small">'+e(s.approach)+'</div></td>'+cell(s.rating,s.scored,s.rating!=null&&s.rating===bestO)+
sk.map(function(x){var v=s.skills&&s.skills[x[0]];return cell(v&&v.rating,v&&v.n,v&&v.rating!=null&&v.rating===best[x[0]])}).join('')+cell(s.away_rating,s.away_scored,s.away_rating!=null&&s.away_rating===bestA)+
'<td class="num">'+(s.trend==null?'–':(s.trend>0?'+':'')+e(s.trend))+'</td><td class="num" title="hard or expert, exams">'+e(s.scored)+' <span class="sub">('+e(s.hard)+', '+e(s.exams)+')</span></td></tr>'}).join('')+'</table></div>'}).join('');
document.getElementById('lessons').innerHTML=d.lessons.map(function(l){return '<details><summary>'+e(l.at.slice(5,16).replace('T',' '))+' · '+NAMES[l.track]+' '+e(l.role)+' · '+e(l.format||'lesson')+', '+e(l.difficulty||'medium')+' · '+e(l.where||'home')+' · '+e(l.topic)+'</summary><p>'+(l.scores||[]).map(function(s){return e(s.name)+' '+e(s.score)}).join(' · ')+(l.cost_usd!=null?' · $'+e(l.cost_usd):'')+'</p><p>'+(l.sources||[]).map(function(s){return /^https?:/.test(s.url)?'<a href="'+e(s.url)+'" target="_blank" rel="noopener">'+e(s.title)+'</a> ('+e(s.type)+')':e(s.title)}).join('<br>')+'</p><pre>'+e(l.lesson)+'</pre>'+(l.scenario?'<p><b>Scenario:</b> '+e(l.scenario)+'</p>':'')+'</details>'}).join('')||'<p class="sub">Nothing marked yet.</p>';
document.getElementById('pbs').innerHTML=Object.keys(d.playbooks).map(function(k){var t=k.split('/');return '<details><summary>'+NAMES[t[0]]+' · '+e(t[1])+'</summary><pre>'+e(d.playbooks[k]||'Nothing yet.')+'</pre></details>'}).join('');
});`);
}

export function interviewPageHtml(id) {
  return shell('Interview', `<h1 id="h">Interview</h1><div class="sub" id="meta"></div><div id="pack"></div><h2>Ask them anything</h2><div class="chat" id="chat"></div>
<textarea id="q" placeholder="e.g. Walk me through your first week. What if nothing sells by February?"></textarea><div class="row"><button id="ask">Ask</button></div>
<h2>Decision</h2><textarea id="note" placeholder="Optional: why (goes into their notebook if not yet)"></textarea><div class="row"><button class="hire" id="hire">Hire</button><button class="no" id="no">Not yet</button></div><p class="sub" id="done"></p>`, `
var ID=${Number(id)};
function render(d){if(!d)return;var c=d.candidate||{},p=d.pack||{};
document.getElementById('h').textContent='Interview: '+(c.name||'');
document.getElementById('meta').textContent=(c.role||'')+' · '+(c.business||'')+' · rating '+c.rating+'/100 over '+c.scored+' tests ('+c.hard+' hard or expert, '+c.exams+' exams) · '+(c.away_rating==null?'':c.away_rating+' in other businesses · ')+String(d.status).replace('_',' ');
document.getElementById('pack').innerHTML='<div class="box"><b>'+e(p.headline)+'</b><br><span class="sub">'+e(c.approach)+'</span>'+(d.why?'<br><br>Reviewer: '+e(d.why):'')+'</div>'+
'<div class="cards">'+(c.skills||[]).map(function(x){return '<div class="card"><span>'+e(x.label)+'</span><b>'+(x.rating==null?'–':e(Math.round(x.rating)))+'</b></div>'}).join('')+'</div>'+
'<h2>90-day plan</h2><ol>'+(p.plan_90_days||[]).map(function(x){return '<li>'+e(x)+'</li>'}).join('')+'</ol>'+
'<h2>First changes</h2><ul>'+(p.first_changes||[]).map(function(x){return '<li><b>'+e(x.what)+'</b>: '+e(x.why)+'</li>'}).join('')+'</ul>'+
(p.new_business?'<h2>A new business they would start for you</h2><p>'+e(p.new_business)+'</p>':'')+'<h2>What they expect</h2><p><b>30 days:</b> '+e(p.expect_30_days)+'</p><p><b>90 days:</b> '+e(p.expect_90_days)+'</p><p><b>Risks:</b> '+e(p.risks)+'</p><p><b>Needs:</b> '+e(p.needs)+'</p>'+
'<h2>Scenarios</h2>'+(p.scenarios||[]).map(function(s){return '<details><summary>'+e(String(s.situation).slice(0,120))+'…</summary><p class="sub">'+e(s.situation)+'</p><p>'+e(s.answer)+'</p></details>'}).join('');
document.getElementById('chat').innerHTML=(d.transcript||[]).map(function(m){return '<div class="msg '+(m.who==='reece'?'me':'them')+'">'+e(m.text)+'</div>'}).join('');
var closed=!(d.status==='invited'||d.status==='in_progress');['ask','hire','no'].forEach(function(b){document.getElementById(b).disabled=closed});
if(closed)document.getElementById('done').textContent='Decided: '+String(d.status).replace('_',' ')+(d.note?' ('+d.note+')':'');}
function load(){api('/camp/interview/'+ID+'/data').then(render)}
document.getElementById('ask').onclick=function(){var q=document.getElementById('q').value.trim();if(!q)return;var b=this;b.disabled=true;b.textContent='Thinking…';
document.getElementById('chat').insertAdjacentHTML('beforeend','<div class="msg me">'+e(q)+'</div>');document.getElementById('q').value='';
api('/camp/interview/'+ID+'/ask',{q:q}).then(function(r){b.disabled=false;b.textContent='Ask';if(r&&r.answer)document.getElementById('chat').insertAdjacentHTML('beforeend','<div class="msg them">'+e(r.answer)+'</div>');else if(r&&r.error)document.getElementById('done').textContent=r.error})};
function decide(x){var n=document.getElementById('note').value;api('/camp/interview/'+ID+'/decide',{decision:x,note:n}).then(function(r){document.getElementById('done').textContent=r&&r.result||'';load()})}
document.getElementById('hire').onclick=function(){decide('hire')};document.getElementById('no').onclick=function(){decide('not_yet')};
load();`);
}
