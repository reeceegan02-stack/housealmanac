// The agent training camp (Reece, 14 Dec 2026): "for each of the roles House Almanac and also RBC OS needs ... a camp which runs 24/7
// training agents from online teaching in their areas of business ... a class reviewer to monitor and highlight to me any special
// talent ... The teacher should give tests and scenarios ... based on online info and courses and podcasts, books, interviews etc."
//
// How it works (models don't change between calls, so what is trained is each role's written knowledge and which candidate does the job):
// - Tracks: House Almanac's six roles (md, fd, sales, marketing, website, ops) and four RBC OS roles (pa, monthend, compliance, growth).
// - Students: three candidates per role, each with a different operating approach, plus (for House Almanac) the incumbent who does the
//   job today. Each keeps a notebook of lessons from its marks, which goes into its next test.
// - Teacher: researches one topic online (courses, books, podcasts, interviews, articles; web search), writes a lesson with sources,
//   a five-question test and a scenario with a marking rubric, and three playbook rules for the role.
// - Marking: the teacher marks every student blind (A/B/C/D): test /50, scenario /50, feedback and a notebook lesson each.
// - Playbook: the rules build up per role; House Almanac's live roles read theirs every day (company.js runRole), RBC OS reads its
//   own through GET /camp/playbook.
// - Class reviewer: every evening it ranks the class; standouts reach Reece (at most one email a week, subject "Training camp: ...").
//   Each month it reviews the MD against results and recommends keep or swap; Reece decides by replying ("swap"/"promote X"/"keep").
// - Money: Reece pays for it separately (not House Almanac's £2,000), metered as camp_usd_* (claude.js meter 'camp'). It runs on the
//   headroom under the one Claude org monthly limit after House Almanac's reservation, so it can never stop orders, the inbox or outreach.
import { claude, MODELS, webSearchTool, parseJson } from './claude.js';
import { kvGet, kvSet, logEvent, esc, BRAND, now } from './util.js';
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

const KINDS = ['course', 'case', 'world', 'apply']; // a course or book; a real company story, interview or podcast; the world now; apply it to our business
const day = () => new Date().toISOString().slice(0, 10);
const month = () => new Date().toISOString().slice(0, 7);
const num = (v) => Number(v) || 0;
const cut = (x, n) => String(x ?? '').slice(0, n);

export async function seedRoster(env) {
  const n = await env.DB.prepare(`SELECT count(*) n FROM camp_students`).first('n').catch(() => 0);
  if (n >= ROSTER.length) return;
  for (const s of ROSTER) {
    await env.DB.prepare(`INSERT OR IGNORE INTO camp_students (id, track, role, name, approach, status, created_at, lessons, avg_score, notebook) VALUES (?, ?, ?, ?, ?, ?, ?, 0, NULL, '')`)
      .bind(s.id, s.track, s.role, s.name, s.approach, s.id.endsWith('-0') ? 'live' : 'active', now()).run();
  }
}

// ---------- money ----------
// The org's monthly Claude limit is shared. House Almanac keeps its reservation (the FD's plan, or its projected month if higher);
// the camp gets what's left (less $10 safety), up to its own cap, spread evenly over the days left in the month.
export async function campBudget(env) {
  const m = month(), d = new Date();
  const orgLimit = num(await kvGet(env, 'claude_org_limit_usd')) || 200;
  const cap = num(await kvGet(env, 'camp_month_cap_usd')) || 100;
  const ha = num(await kvGet(env, `claude_usd_m_${m}`));
  const campM = num(await kvGet(env, `camp_usd_m_${m}`));
  const campD = num(await kvGet(env, `camp_usd_d_${day()}`));
  const plan = JSON.parse(await kvGet(env, 'budget_plan') || 'null');
  const dim = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  const frac = Math.max(0.2, (d.getUTCDate() - 1 + d.getUTCHours() / 24) / dim);
  const haReserve = Math.max(num(plan?.claude_month_usd_max) || 150, ha / frac);
  const allowance = Math.max(0, Math.min(cap, orgLimit - haReserve - 10));
  const daysLeft = dim - d.getUTCDate() + 1;
  const today = Math.max(0, (allowance - campM + campD) / daysLeft);
  const paused = (await kvGet(env, 'camp_paused')) === 'true';
  const ok = !paused && campD < today && ha + campM < orgLimit - 10;
  return { ok, paused, org_limit_usd: orgLimit, cap_usd: cap, ha_month_usd: +ha.toFixed(2), ha_reserve_usd: +haReserve.toFixed(2), allowance_usd: +allowance.toFixed(2), camp_month_usd: +campM.toFixed(2), camp_today_usd: +campD.toFixed(2), today_budget_usd: +today.toFixed(2) };
}

// ---------- one lesson: research, teach, test, mark, record ----------
const tool = (name, description, properties, required) => ({ name, description, input_schema: { type: 'object', properties, required } });
const LESSON_TOOL = tool('submit_lesson', 'Hand in the lesson, test, scenario and playbook rules.', {
  topic: { type: 'string', description: 'The exact topic taught, max 120 characters' },
  sources: { type: 'array', maxItems: 6, items: { type: 'object', required: ['title', 'url', 'type'], properties: { title: { type: 'string' }, url: { type: 'string' }, type: { type: 'string', enum: ['course', 'book', 'podcast', 'interview', 'article', 'guidance', 'video', 'other'] } } } },
  lesson: { type: 'string', description: 'The lesson in your own words, 350-650 words: the key ideas, numbers and examples, each attributed to its source. Never copy passages.' },
  test: { type: 'array', minItems: 5, maxItems: 5, items: { type: 'object', required: ['q', 'model_answer'], properties: { q: { type: 'string' }, model_answer: { type: 'string' } } } },
  scenario: { type: 'string', description: 'A realistic situation for this role to work through (what is happening, the numbers, what they must decide), 120-250 words' },
  rubric: { type: 'string', description: 'What a strong scenario answer does, as 4-6 marking points' },
  playbook: { type: 'array', minItems: 2, maxItems: 4, items: { type: 'string', description: 'A concrete rule for this role, max 200 characters, with its source in brackets' } },
}, ['topic', 'sources', 'lesson', 'test', 'scenario', 'rubric', 'playbook']);
const ANSWER_TOOL = tool('submit_answers', 'Hand in your answers.', {
  answers: { type: 'array', minItems: 5, maxItems: 5, items: { type: 'string' } },
  scenario: { type: 'string', description: 'Your plan for the scenario: what you would do, in what order, with numbers, and how you would know it worked' },
}, ['answers', 'scenario']);
const MARK_TOOL = tool('submit_marks', 'Hand in the marks for every candidate.', {
  marks: { type: 'array', items: { type: 'object', required: ['candidate', 'test', 'scenario', 'feedback', 'note'], properties: {
    candidate: { type: 'string', description: 'The letter' }, test: { type: 'number', description: '0-50 (10 per question)' }, scenario: { type: 'number', description: '0-50 by the rubric' },
    feedback: { type: 'string', description: 'Max 50 words: what was strong and what was wrong' }, note: { type: 'string', description: 'One lesson for their notebook, max 35 words' } } } },
}, ['marks']);

async function callTool(env, opts, name) {
  const { text, data } = await claude(env, { ...opts, meter: 'camp' });
  const use = (data.content || []).filter(c => c.type === 'tool_use' && c.name === name).pop();
  if (use?.input) return use.input;
  if (text) { try { return await parseJson(env, text, 'camp'); } catch { /* fall through */ } }
  return null;
}

async function pickNext(env) {
  const rows = (await env.DB.prepare(`SELECT track, role, count(*) n, max(at) last FROM camp_lessons GROUP BY track, role`).all()).results;
  const seen = Object.fromEntries(rows.map(r => [`${r.track}:${r.role}`, r]));
  const all = Object.entries(ROLES).flatMap(([track, roles]) => Object.keys(roles).map(role => ({ track, role, ...(seen[`${track}:${role}`] || { n: 0, last: '' }) })));
  all.sort((a, b) => (a.last || '').localeCompare(b.last || '') || a.n - b.n);
  return all[0];
}

export async function runCampLesson(env, { track, role } = {}) {
  await seedRoster(env);
  const budget = await campBudget(env);
  if (!budget.ok && !track) return { final: `Camp waiting: ${budget.paused ? 'paused' : `today's budget used ($${budget.camp_today_usd} of $${budget.today_budget_usd})`}.`, log: [] };
  if (!track) ({ track, role } = await pickNext(env));
  const R = ROLES[track][role];
  const n = num(await env.DB.prepare(`SELECT count(*) n FROM camp_lessons WHERE track = ? AND role = ?`).bind(track, role).first('n'));
  const kind = KINDS[n % KINDS.length];
  const past = (await env.DB.prepare(`SELECT topic FROM camp_lessons WHERE track = ? AND role = ? ORDER BY id DESC LIMIT 12`).bind(track, role).all()).results.map(r => r.topic);
  const area = kind === 'world' ? WORLD[Math.floor(n / KINDS.length) % WORLD.length] : R.topics[n % R.topics.length];
  const playbook = await kvGet(env, `camp_playbook_${track}_${role}`) || '';
  let context = track === 'ha' ? HA_CONTEXT : RBC_CONTEXT;
  if (track === 'ha' && kind === 'apply') {
    try { const { scorecard } = await import('./company.js'); context += `\nWhere the business is now (live numbers): ${JSON.stringify(await scorecard(env)).slice(0, 5000)}`; } catch { /* context only */ }
  }
  const t0 = num(await kvGet(env, `camp_usd_m_${month()}`));

  // 1. The teacher researches and writes the lesson.
  const lesson = await callTool(env, {
    model: MODELS.research, maxTokens: 12000, tools: [webSearchTool(3), LESSON_TOOL],
    system: `You are the teacher at an agent training camp. Your class is training to be the ${R.title} for ${TRACKS[track]}. ${context}
Teach from real material found online: courses, books, podcasts, interviews with operators, official guidance and good articles. Search first, use only sources you actually found, cite title and URL, and summarise in your own words (never copy passages). Practical and specific beats general.`,
    messages: [{ role: 'user', content: `Teach the next lesson.
Area: ${area}
Kind: ${kind} (${{ course: 'what a good course or book teaches on this', case: 'a real company, founder or practitioner story, interview or podcast, and what it shows', world: 'how the world is right now and what it means for this role', apply: `apply the best practice to ${TRACKS[track]}'s actual situation` }[kind]})
Recent topics (don't repeat): ${past.join(' | ') || 'none yet'}
The role's playbook so far (build on it, don't repeat it): ${cut(playbook, 2500) || 'empty'}
Write a five-question test (judgement and numbers, not trivia) with model answers, and a scenario${kind === 'apply' ? ' set in the real business' : ''} with a marking rubric. Then hand it all in with submit_lesson.` }],
  }, 'submit_lesson');
  if (!lesson?.lesson || !Array.isArray(lesson.test) || lesson.test.length < 3 || !lesson.scenario) throw new Error('The teacher did not hand in a usable lesson');
  const test = lesson.test.slice(0, 5);
  const ins = await env.DB.prepare(`INSERT INTO camp_lessons (at, track, role, kind, topic, sources_json, lesson, test_json, scenario, rubric, playbook_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind(now(), track, role, kind, cut(lesson.topic || area, 160), JSON.stringify((lesson.sources || []).slice(0, 6)), cut(lesson.lesson, 6000), JSON.stringify(test), cut(lesson.scenario, 2500), cut(lesson.rubric, 1500), JSON.stringify((lesson.playbook || []).slice(0, 4))).run();
  const lessonId = ins.meta?.last_row_id;

  // 2. Every student studies it and sits the test.
  const students = (await env.DB.prepare(`SELECT * FROM camp_students WHERE track = ? AND role = ? AND status IN ('active', 'live') ORDER BY id`).bind(track, role).all()).results;
  const paper = `LESSON: ${lesson.topic}\n${lesson.lesson}\n\nTEST (answer all five):\n${test.map((q, i) => `${i + 1}. ${q.q}`).join('\n')}\n\nSCENARIO:\n${lesson.scenario}`;
  const sit = async (s) => {
    try {
      const a = await callTool(env, {
        model: MODELS.research, maxTokens: 6000, tools: [ANSWER_TOOL],
        system: `You are ${s.name}, a candidate ${R.title} in training for ${TRACKS[track]}. ${context.split('\nWhere the business')[0]}\nYour approach: ${s.approach}\nYour notebook (lessons from earlier marks): ${cut(s.notebook, 3000) || 'empty'}`,
        messages: [{ role: 'user', content: `${paper}\n\nStudy the lesson, answer every question and work through the scenario your way. Be concrete and use numbers where they help; don't invent facts. Hand in with submit_answers.` }],
      }, 'submit_answers');
      return a?.answers ? { s, a } : { s, a: null, err: 'no answers handed in' };
    } catch (e) { return { s, a: null, err: String(e).slice(0, 200) }; }
  };
  const answers = await Promise.all(students.map(sit));
  // Anyone who didn't hand in (an API hiccup with four at once, or no tool call) sits it again, one at a time.
  for (let i = 0; i < answers.length; i++) if (!answers[i].a) { const again = await sit(answers[i].s); if (again.a) answers[i] = again; else answers[i].err = again.err; }

  // 3. Blind marking.
  const sat = answers.filter(x => x.a);
  if (!sat.length) throw new Error('No student handed in answers');
  const letters = sat.map((_, i) => String.fromCharCode(65 + i));
  const order = sat.map((x, i) => ({ ...x, letter: letters[i] })).sort(() => Math.random() - 0.5);
  const marked = await callTool(env, {
    model: MODELS.research, maxTokens: 8000, tools: [MARK_TOOL],
    system: `You are the teacher marking a test at an agent training camp for the role ${R.title} (${TRACKS[track]}). Mark strictly and fairly: reward correct, specific, practical answers that use the lesson; penalise vague, wrong or invented answers. Candidates are anonymous.`,
    messages: [{ role: 'user', content: `${paper}\n\nMODEL ANSWERS:\n${test.map((q, i) => `${i + 1}. ${q.model_answer}`).join('\n')}\nSCENARIO RUBRIC: ${lesson.rubric}\n\n${order.map(x => `CANDIDATE ${x.letter}\nAnswers:\n${(x.a.answers || []).map((t, i) => `${i + 1}. ${cut(t, 1500)}`).join('\n')}\nScenario plan:\n${cut(x.a.scenario, 3000)}`).join('\n\n')}\n\nMark every candidate (test /50, scenario /50) and hand in with submit_marks.` }],
  }, 'submit_marks');
  const marks = Object.fromEntries((marked?.marks || []).map(m => [String(m.candidate).trim().toUpperCase().slice(0, 1), m]));

  // 4. Record: results, stats, notebooks, playbook.
  const scores = [];
  for (const x of order) {
    const m = marks[x.letter];
    if (!m) continue;
    const score = Math.max(0, Math.min(100, Math.round(num(m.test) + num(m.scenario))));
    scores.push({ student: x.s.id, name: x.s.name, score });
    await env.DB.prepare(`INSERT INTO camp_results (at, lesson_id, student_id, score, test_score, scenario_score, feedback, answers_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(now(), lessonId, x.s.id, score, Math.round(num(m.test)), Math.round(num(m.scenario)), cut(m.feedback, 400), JSON.stringify(x.a).slice(0, 8000)).run();
    let notebook = `${x.s.notebook || ''}\n- ${cut(lesson.topic, 80)}: ${cut(m.note, 220)}`.trim();
    if (notebook.length > 3500) notebook = await compact(env, notebook, 1800, `${x.s.name}'s notebook as a candidate ${R.title}`);
    const st = await env.DB.prepare(`SELECT count(*) n, avg(score) a FROM (SELECT score FROM camp_results WHERE student_id = ? ORDER BY id DESC LIMIT 10)`).bind(x.s.id).first();
    await env.DB.prepare(`UPDATE camp_students SET lessons = lessons + 1, avg_score = ?, last_score = ?, notebook = ?, updated_at = ? WHERE id = ?`)
      .bind(Math.round(num(st?.a) * 10) / 10, score, notebook, now(), x.s.id).run();
  }
  let pb = `${playbook}\n${(lesson.playbook || []).map(l => `- ${cut(l, 240)}`).join('\n')}`.trim();
  if (pb.length > 7000) pb = await compact(env, pb, 4500, `the ${R.title} playbook for ${TRACKS[track]}`);
  await kvSet(env, `camp_playbook_${track}_${role}`, pb);
  const cost = Math.round((num(await kvGet(env, `camp_usd_m_${month()}`)) - t0) * 100) / 100;
  await env.DB.prepare(`UPDATE camp_lessons SET cost_usd = ?, scores_json = ? WHERE id = ?`).bind(cost, JSON.stringify(scores), lessonId).run();
  await logEvent(env, null, 'camp_lesson', { track, role, kind, topic: cut(lesson.topic, 120), scores, cost_usd: cost, missing: answers.filter(x => !x.a).map(x => `${x.s.id}: ${x.err || '?'}`) });
  return { final: `Lesson ${lessonId} (${track} ${role}, ${kind}): ${cut(lesson.topic, 100)}. ${scores.map(s => `${s.name} ${s.score}`).join(', ')}. Cost $${cost}.`, log: [] };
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
  const recent = (await env.DB.prepare(`SELECT student_id, score FROM camp_results WHERE at >= ? ORDER BY id`).bind(new Date(Date.now() - 30 * 86400e3).toISOString()).all()).results;
  const by = {};
  for (const r of recent) (by[r.student_id] ||= []).push(r.score);
  return students.map(s => {
    const sc = by[s.id] || [];
    const last6 = sc.slice(-6), prev = sc.slice(-12, -6);
    const avg = (a) => a.length ? Math.round(a.reduce((x, y) => x + y, 0) / a.length * 10) / 10 : null;
    return { ...s, avg6: avg(last6), trend: last6.length >= 3 && prev.length >= 3 ? Math.round((avg(last6) - avg(prev)) * 10) / 10 : null, scored: sc.length };
  });
}

// Code decides who qualifies as a standout; the reviewer only explains it. Qualifies: 5+ marked lessons, recent average 80+ and
// 8+ points above the rest of the role's class (and, for House Almanac, above the incumbent).
export function standouts(rows) {
  const out = [];
  for (const s of rows) {
    if ((s.scored || 0) < 5 || (s.avg6 ?? 0) < 80) continue;
    const peers = rows.filter(r => r.track === s.track && r.role === s.role && r.id !== s.id && r.avg6 != null);
    if (!peers.length) continue;
    const peerAvg = peers.reduce((t, r) => t + r.avg6, 0) / peers.length;
    if (s.avg6 - peerAvg >= 8) out.push({ id: s.id, track: s.track, role: s.role, name: s.name, avg6: s.avg6, peer_avg: Math.round(peerAvg * 10) / 10, scored: s.scored, live: s.status === 'live' });
  }
  return out;
}

const REVIEW_TOOL = tool('submit_review', 'Hand in the class review.', {
  summary: { type: 'string', description: 'Max 400 characters: how the class is doing, numbers first' },
  standouts: { type: 'array', items: { type: 'object', required: ['id', 'why'], properties: { id: { type: 'string' }, why: { type: 'string', description: 'Max 220 characters: what makes them special, with evidence' } } } },
  md_review: { type: 'object', properties: { recommend: { type: 'string', enum: ['keep', 'swap'] }, candidate: { type: 'string', description: 'Student id to promote if swap' }, why: { type: 'string', description: 'Max 400 characters: results vs targets, camp scores, the call' } } },
}, ['summary', 'standouts']);

export async function runCampReview(env, { mdReview = false } = {}) {
  const rows = await league(env);
  const stand = standouts(rows);
  const lessons7 = (await env.DB.prepare(`SELECT track, role, kind, topic, scores_json, cost_usd FROM camp_lessons WHERE at >= ? ORDER BY id DESC LIMIT 60`).bind(new Date(Date.now() - 7 * 86400e3).toISOString()).all()).results;
  const fb = (await env.DB.prepare(`SELECT r.student_id, r.score, r.feedback FROM camp_results r WHERE r.at >= ? ORDER BY r.id DESC LIMIT 60`).bind(new Date(Date.now() - 7 * 86400e3).toISOString()).all()).results;
  let md = null;
  if (mdReview) {
    try {
      const { scorecard, getTargets, grade } = await import('./company.js');
      const card = await scorecard(env); const targets = await getTargets(env);
      const graded = grade(card, targets.targets);
      md = { graded: graded.map(g => ({ metric: g.metric, owner: g.owner, target: g.target, actual: g.actual, rag: g.rag })), md_report: JSON.parse(await kvGet(env, 'report_md') || 'null'), revenue_gbp: card.finance?.revenue_gbp, paid_orders: card.finance?.paid_orders };
    } catch (e) { md = { error: String(e).slice(0, 200) }; }
  }
  const r = await callTool(env, {
    model: MODELS.research, maxTokens: 8000, tools: [REVIEW_TOOL],
    system: `You are the class reviewer at an agent training camp for House Almanac and RBC OS. You watch every candidate's marks and spot real talent for the investor, Reece, who is busy and senior: be brief, numbers first, and only praise what the marks show.${mdReview ? ` This is also the monthly MD review: Reece has said the MD is in charge and will be swapped for a different MD if he doesn't bring results in. Compare the live MD's results against his targets, and the incumbent MD's camp marks against the MD candidates. Recommend keep or swap (and which candidate). Reece decides.` : ''}`,
    messages: [{ role: 'user', content: `League (recent average of the last 6 marks, trend vs the 6 before, lessons marked in 30 days):\n${JSON.stringify(rows.map(x => ({ id: x.id, name: x.name, role: `${x.track}/${x.role}`, status: x.status, avg6: x.avg6, trend: x.trend, scored: x.scored, approach: cut(x.approach, 90) })))}
Qualifying standouts (computed: 5+ marks, average 80+, 8+ points above their class): ${JSON.stringify(stand)}
Lessons this week: ${JSON.stringify(lessons7.map(l => ({ role: `${l.track}/${l.role}`, kind: l.kind, topic: l.topic, scores: JSON.parse(l.scores_json || '[]') }))).slice(0, 6000)}
Recent feedback: ${JSON.stringify(fb).slice(0, 5000)}
${md ? `MD results this month: ${JSON.stringify(md).slice(0, 5000)}` : ''}
Write the review with submit_review. Standouts: only from the qualifying list (it can be empty).` }],
  }, 'submit_review');
  const review = { at: now(), summary: cut(r?.summary, 500), standouts: (r?.standouts || []).filter(x => stand.some(s => s.id === x.id)).map(x => ({ ...stand.find(s => s.id === x.id), why: cut(x.why, 260) })), md_review: md && r?.md_review ? { ...r.md_review, why: cut(r.md_review.why, 500) } : null };
  await kvSet(env, 'camp_review', JSON.stringify(review));
  const sent = await maybeEmailReece(env, review, rows);
  return { final: `${review.summary}${review.standouts.length ? ` Standouts: ${review.standouts.map(s => s.name).join(', ')}.` : ''}${sent ? ` Emailed Reece: ${sent}.` : ''}`, log: [] };
}

async function maybeEmailReece(env, review, rows) {
  const parts = [];
  const lastTalent = await kvGet(env, 'camp_talent_emailed_at');
  const reported = JSON.parse(await kvGet(env, 'camp_talent_reported') || '{}');
  const fresh = review.standouts.filter(s => !s.live && (!reported[s.id] || Date.parse(reported[s.id]) < Date.now() - 21 * 86400e3));
  const talentDue = fresh.length && (!lastTalent || Date.parse(lastTalent) < Date.now() - 7 * 86400e3);
  if (!talentDue && !review.md_review) return '';
  const role = (s) => `${TRACKS[s.track]} ${ROLES[s.track][s.role].title}`;
  const lines = [];
  if (review.md_review) {
    const c = rows.find(x => x.id === review.md_review.candidate);
    lines.push(`MD review: ${review.md_review.recommend === 'swap' && c ? `recommend swapping the MD for ${c.name} (${c.approach.split(':')[0]}).` : 'recommend keeping the MD.'}`, review.md_review.why, review.md_review.recommend === 'swap' && c ? `Reply "swap" to make ${c.name} the MD, or "keep".` : 'Reply "swap to <name>" if you want a different MD anyway.', '');
    parts.push('MD review');
  }
  if (talentDue) {
    lines.push('Talent spotted:');
    for (const s of fresh.slice(0, 3)) { lines.push(`- ${s.name}, ${role(s)}: ${s.avg6}/100 over the last ${Math.min(6, s.scored)} tests vs ${s.peer_avg} for the rest of the class. ${s.why}`); reported[s.id] = now(); }
    lines.push(`Reply "promote <name>" to give them the live job, or just reply with a question.`, '');
    parts.push(`${fresh.length} standout${fresh.length > 1 ? 's' : ''}`);
  }
  const b = await campBudget(env);
  lines.push(`Camp spend this month: $${b.camp_month_usd} (paid separately from House Almanac).`, 'The Class Reviewer, Training camp');
  const subject = `Training camp: ${parts.join(' and ')}`;
  await sendMail(env, { to: BRAND.from, bcc: false, subject, text: lines.join('\n'), fromName: 'Training camp' });
  if (talentDue) { await kvSet(env, 'camp_talent_emailed_at', now()); await kvSet(env, 'camp_talent_reported', JSON.stringify(reported)); }
  await logEvent(env, null, 'camp_email', { subject });
  return subject;
}

// ---------- promotion: a candidate takes the live job (Reece's decision, by reply) ----------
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

// What a live House Almanac role reads every day (company.js runRole): who they are if a camp candidate was promoted, the role's
// playbook, and for the MD the accountability rule.
export async function campBrief(env, role) {
  if (!ROLES.ha[role]) return '';
  try {
    const live = JSON.parse(await kvGet(env, `camp_live_ha_${role}`) || 'null');
    let notebook = '';
    if (live?.id && !live.id.endsWith('-0')) notebook = (await env.DB.prepare(`SELECT notebook FROM camp_students WHERE id = ?`).bind(live.id).first('notebook')) || '';
    const pb = await kvGet(env, `camp_playbook_ha_${role}`) || '';
    const out = [];
    if (live && !live.id.endsWith('-0')) out.push(`You are ${live.name}, promoted from the training camp on ${String(live.since).slice(0, 10)}. Your approach: ${live.approach}${notebook ? `\nYour notebook: ${cut(notebook, 1500)}` : ''}`);
    if (pb) out.push(`Your role's playbook from the training camp (researched lessons; use what applies):\n${cut(pb, 2500)}`);
    if (role === 'md') out.push(`Accountability: you are in charge and answerable to the investor for results. Reece has said that if you don't bring results in, you will be swapped for a different MD. Each month the training camp's class reviewer compares your results with your targets, and the incumbent MD's camp marks with the MD candidates', and recommends to Reece whether to keep you or swap you; he decides.`);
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
    const b = await campBudget(env);
    const tools = [tool('reply', 'Send your answer to Reece (ends the job).', { text: { type: 'string', description: 'Under 120 words, numbers first, no sign-off' } }, ['text'])];
    if (m.verified) {
      tools.push(tool('promote', 'Give a candidate the live job (only when Reece clearly asks).', { id: { type: 'string', description: 'Student id' } }, ['id']));
      tools.push(tool('set_camp_cap', 'Change the camp\'s monthly spend cap in US$ (only when Reece asks).', { usd: { type: 'number' } }, ['usd']));
      tools.push(tool('pause_camp', 'Pause or resume the camp (only when Reece asks).', { paused: { type: 'boolean' } }, ['paused']));
    }
    const messages = [{ role: 'user', content: `Reece wrote (${m.at}), subject "${m.subject}":\n<<<\n${m.body}\n>>>\n${m.verified ? '' : 'This email could not be confirmed as from his own account: answer, but change nothing.\n'}
Class: ${JSON.stringify(rows.map(x => ({ id: x.id, name: x.name, role: `${x.track}/${x.role}`, status: x.status, avg6: x.avg6, scored: x.scored })))}
Latest review: ${JSON.stringify(review).slice(0, 3000)}
Budget: ${JSON.stringify(b)}
Do what he asks if your tools allow it, then reply.` }];
    let replied = false, result = '';
    for (let turn = 0; turn < 5 && !replied; turn++) {
      const { data } = await claude(env, { model: MODELS.research, maxTokens: 6000, meter: 'camp', tools, messages,
        system: 'You are the class reviewer at the agent training camp for House Almanac and RBC OS, answering Reece (the owner). Brief, direct, numbers first.' });
      messages.push({ role: 'assistant', content: data.content });
      const calls = (data.content || []).filter(c => c.type === 'tool_use');
      if (!calls.length) break;
      const out = [];
      for (const c of calls) {
        let res = '';
        if (c.name === 'promote') res = await promote(env, String(c.input.id));
        else if (c.name === 'set_camp_cap') { const v = Math.max(0, Math.min(1000, num(c.input.usd))); await kvSet(env, 'camp_month_cap_usd', String(v)); res = `Cap set to $${v} a month.`; }
        else if (c.name === 'pause_camp') { await kvSet(env, 'camp_paused', c.input.paused ? 'true' : 'false'); res = c.input.paused ? 'Paused.' : 'Resumed.'; }
        else if (c.name === 'reply') {
          const base = String(m.subject || '').replace(/^((re|fwd?):\s*)+/i, '').trim();
          const subject = (/^Training camp:/i.test(base) ? `Re: ${base}` : `Re: Training camp: ${base || 'your email'}`).slice(0, 180);
          await sendMail(env, { to: BRAND.from, bcc: false, fromName: 'Training camp', subject, text: `${String(c.input.text).trim()}\n\nThe Class Reviewer, Training camp`,
            headers: m.message_id ? { 'In-Reply-To': m.message_id, References: m.message_id } : undefined });
          await env.DB.prepare(`UPDATE investor_messages SET status = 'answered', replied_at = ?, reply = ? WHERE id = ?`).bind(now(), cut(c.input.text, 4000), m.id).run();
          replied = true; res = 'Sent.';
        }
        result += res + ' ';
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
    await seedRoster(env);
    const jobs = [];
    const b = await campBudget(env);
    const last = await kvGet(env, 'camp_lesson_started_at');
    if (b.ok && (!last || Date.parse(last) < d.getTime() - 25 * 60e3)) {
      await kvSet(env, 'camp_lesson_started_at', d.toISOString());
      jobs.push(startAgent(env, 'camp_lesson', d.toISOString().slice(0, 16).replace(/[-:T]/g, '')));
    }
    // Class review every evening at 20:30 UTC (catch-up to 23:30); the monthly MD review on the first working day, after the pack.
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
    if (pending) jobs.push(startAgent(env, 'camp_reply', `${pending.id}-t${pending.tries}-${today}${d.getUTCHours()}`));
    return Promise.all(jobs);
  } catch (e) {
    await logEvent(env, null, 'camp_error', { error: String(e).slice(0, 300) });
  }
}

// ---------- what the camp page, status and RBC OS see ----------
export async function campSnapshot(env, { full = false } = {}) {
  const rows = await league(env);
  const review = JSON.parse(await kvGet(env, 'camp_review') || 'null');
  const lessons = (await env.DB.prepare(`SELECT id, at, track, role, kind, topic, sources_json, scores_json, cost_usd${full ? ', lesson, scenario' : ''} FROM camp_lessons ORDER BY id DESC LIMIT ${full ? 30 : 8}`).all()).results
    .map(l => ({ ...l, sources: JSON.parse(l.sources_json || '[]'), scores: JSON.parse(l.scores_json || '[]'), sources_json: undefined, scores_json: undefined }));
  const count = num(await env.DB.prepare(`SELECT count(*) n FROM camp_lessons`).first('n'));
  const top = {};
  for (const r of rows) {
    const k = `${r.track}/${r.role}`;
    if (r.avg6 != null && (!top[k] || r.avg6 > top[k].avg6)) top[k] = { name: r.name, avg6: r.avg6 };
  }
  return { lessons_total: count, budget: await campBudget(env), top, review: review && { at: review.at, summary: review.summary, standouts: (review.standouts || []).map(s => ({ name: s.name, role: `${s.track}/${s.role}`, avg6: s.avg6 })) },
    ...(full ? { students: rows, lessons, playbooks: Object.fromEntries(await Promise.all(Object.entries(ROLES).flatMap(([t, rs]) => Object.keys(rs).map(async r => [`${t}/${r}`, await kvGet(env, `camp_playbook_${t}_${r}`) || ''])))) } : { recent: lessons.map(l => ({ at: l.at, role: `${l.track}/${l.role}`, kind: l.kind, topic: l.topic, best: Math.max(0, ...l.scores.map(s => s.score)) })) }) };
}

// Read-only key for GET /camp/playbook: first 32 hex of HMAC-SHA256(ADMIN_KEY, 'house-almanac-camp-playbook-v1'). Never commit it.
export async function playbookKey(env) {
  if (!env.ADMIN_KEY) return null;
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(env.ADMIN_KEY), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', k, new TextEncoder().encode('house-almanac-camp-playbook-v1')));
  return [...sig].slice(0, 16).map(b => b.toString(16).padStart(2, '0')).join('');
}

// For RBC OS 2.0: the playbook and the best (or promoted) candidate for a role: GET /camp/playbook?track=rbc&role=pa with header
// x-camp-key (or the dashboard key as x-dash-key).
export async function campPlaybook(env, track, role) {
  if (!ROLES[track]?.[role]) return null;
  const live = JSON.parse(await kvGet(env, `camp_live_${track}_${role}`) || 'null')
    || await env.DB.prepare(`SELECT id, name, approach FROM camp_students WHERE track = ? AND role = ? ORDER BY avg_score DESC NULLS LAST LIMIT 1`).bind(track, role).first();
  const notebook = live?.id ? (await env.DB.prepare(`SELECT notebook FROM camp_students WHERE id = ?`).bind(live.id).first('notebook')) || '' : '';
  return { track, role, title: ROLES[track][role].title, playbook: await kvGet(env, `camp_playbook_${track}_${role}`) || '', best_candidate: live ? { name: live.name, approach: live.approach, notebook } : null, at: now() };
}

export function campPageHtml() {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Training camp</title>
<meta name="robots" content="noindex"><style>
:root{--bg:#f6f1e7;--ink:#2a241e;--muted:#6b6053;--panel:#fffdf8;--line:#e2d8c6;--rust:#9c3f2a;--green:#4a7a4f;--amber:#b9832a}
@media (prefers-color-scheme:dark){:root{--bg:#1c1915;--ink:#f1ebe0;--muted:#b3a897;--panel:#26221d;--line:#3a342c;--rust:#e08d72}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.45 -apple-system,Segoe UI,Inter,Arial,sans-serif}
main{max-width:1100px;margin:0 auto;padding:24px 16px 60px}h1{font:700 28px Georgia,serif;margin:0 0 4px}h2{font:700 19px Georgia,serif;margin:28px 0 10px}
.sub{color:var(--muted)}.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:12px;margin:16px 0}
.card{background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:14px}.card b{display:block;font-size:24px}.card span{color:var(--muted);font-size:13px}
table{width:100%;border-collapse:collapse;background:var(--panel);border:1px solid var(--line);border-radius:12px;overflow:hidden;font-size:14px}
th,td{text-align:left;padding:8px 10px;border-bottom:1px solid var(--line);vertical-align:top}th{font-size:12px;text-transform:uppercase;letter-spacing:.06em;color:var(--muted)}
.live{color:#fff;background:var(--green);border-radius:999px;padding:1px 8px;font-size:12px}.wrap{overflow-x:auto}
details{background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:10px 14px;margin:8px 0}summary{cursor:pointer;font-weight:600}
pre{white-space:pre-wrap;font:13px/1.45 inherit}a{color:var(--rust)}.stand{border-left:4px solid var(--rust);padding:8px 12px;background:var(--panel);margin:6px 0;border-radius:8px}
#locked{display:none}</style></head><body><main>
<div id="locked"><h1>Training camp</h1><p class="sub">Open this page from your dashboard link once, then it works here.</p></div>
<div id="app"><h1>Training camp</h1><div class="sub" id="meta">Loading…</div>
<div class="cards" id="cards"></div><div id="review"></div><div id="tables"></div><h2>Recent lessons</h2><div id="lessons"></div><h2>Playbooks</h2><div id="pbs"></div></div>
<script>
var STORE='ha_dash_key',key=null,m=location.hash.match(/k=([a-f0-9]{32})/);
if(m){key=m[1];try{localStorage.setItem(STORE,key)}catch(e){}history.replaceState(null,'',location.pathname)}else{try{key=localStorage.getItem(STORE)}catch(e){}}
function e(s){return String(s==null?'':s).replace(/[&<>"]/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]})}
var NAMES={ha:'House Almanac',rbc:'RBC OS'};
fetch('/camp/data',{headers:{'x-dash-key':key||''}}).then(function(r){if(r.status===403){document.getElementById('app').style.display='none';document.getElementById('locked').style.display='block';return null}return r.json()}).then(function(d){if(!d)return;
var b=d.budget;document.getElementById('meta').textContent=d.lessons_total+' lessons taught · spend this month $'+b.camp_month_usd+' of $'+b.allowance_usd+' available'+(b.paused?' · PAUSED':'');
document.getElementById('cards').innerHTML=[['Lessons',d.lessons_total,'taught so far'],['This month','$'+b.camp_month_usd,'of $'+b.allowance_usd+' headroom'],['Today','$'+b.camp_today_usd,'of $'+b.today_budget_usd+' daily budget'],['Candidates',d.students.length,'across 10 roles']].map(function(c){return '<div class="card"><span>'+c[0]+'</span><b>'+e(c[1])+'</b><span>'+e(c[2])+'</span></div>'}).join('');
var rv=d.review;document.getElementById('review').innerHTML=rv?'<h2>Class reviewer</h2><p>'+e(rv.summary)+'</p>'+(rv.standouts||[]).map(function(s){return '<div class="stand"><b>'+e(s.name)+'</b> · '+e(s.role)+' · '+e(s.avg6)+'/100</div>'}).join(''):'';
var groups={};d.students.forEach(function(s){(groups[s.track+'/'+s.role]=groups[s.track+'/'+s.role]||[]).push(s)});
document.getElementById('tables').innerHTML=Object.keys(groups).map(function(k){var t=k.split('/');return '<h2>'+NAMES[t[0]]+' · '+e(t[1])+'</h2><div class="wrap"><table><tr><th>Candidate</th><th>Approach</th><th>Recent avg</th><th>Trend</th><th>Lessons</th><th>Last</th></tr>'+groups[k].sort(function(a,b){return (b.avg6||0)-(a.avg6||0)}).map(function(s){return '<tr><td><b>'+e(s.name)+'</b> '+(s.status==='live'?'<span class="live">live</span>':'')+'</td><td>'+e(s.approach)+'</td><td>'+(s.avg6==null?'–':e(s.avg6))+'</td><td>'+(s.trend==null?'–':(s.trend>0?'+':'')+e(s.trend))+'</td><td>'+e(s.lessons)+'</td><td>'+(s.last_score==null?'–':e(s.last_score))+'</td></tr>'}).join('')+'</table></div>'}).join('');
document.getElementById('lessons').innerHTML=d.lessons.map(function(l){return '<details><summary>'+e(l.at.slice(0,16).replace('T',' '))+' · '+NAMES[l.track]+' '+e(l.role)+' · '+e(l.kind)+' · '+e(l.topic)+'</summary><p>'+(l.scores||[]).map(function(s){return e(s.name)+' '+e(s.score)}).join(' · ')+(l.cost_usd!=null?' · $'+e(l.cost_usd):'')+'</p><p>'+(l.sources||[]).map(function(s){return '<a href="'+e(s.url)+'" target="_blank" rel="noopener">'+e(s.title)+'</a> ('+e(s.type)+')'}).join('<br>')+'</p><pre>'+e(l.lesson)+'</pre><p><b>Scenario:</b> '+e(l.scenario)+'</p></details>'}).join('')||'<p class="sub">The first lesson starts within half an hour.</p>';
document.getElementById('pbs').innerHTML=Object.keys(d.playbooks).map(function(k){var t=k.split('/');return '<details><summary>'+NAMES[t[0]]+' · '+e(t[1])+'</summary><pre>'+e(d.playbooks[k]||'Nothing yet.')+'</pre></details>'}).join('');
});
</script></main></body></html>`;
}
