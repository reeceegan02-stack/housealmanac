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

export const TRACKS = { team: "Reece's team" };

const HA_CONTEXT = `House Almanac is a two-month-old UK online business selling personalised house-history map prints (£19 digital, £39 unframed A3, £89 framed A3, A2 sizes; a £75 completion gift for estate agents), sold through its own website, Etsy and cold email to estate agents. It is run by AI agents (MD, FD and heads of sales, marketing, website and operations) on a £2,000 budget from one investor; printing is outsourced (print on demand). England and Wales addresses only.`;
const RBC_CONTEXT = `RBC (Refined Business Consulting) is a one-person UK fractional finance director practice serving a handful of SME clients (e-commerce, healthcare distribution, contracting and services) using QuickBooks, FreeAgent, Square and similar tools. RBC OS is its AI operating system: a PA reads and routes email and drafts replies in the founder's tone; doers prepare month-end work and management packs; compliance tracks VAT, payroll, HMRC and Companies House deadlines; growth finds new fractional clients. Payments and HMRC submissions always wait for the founder's approval.`;

const FUTURE_CONTEXT = `The Future team is the bench of specialists Reece (the investor and owner) is building for where his businesses are going, not only where they are now: House Almanac (online personalised prints), RBC (a fractional finance director practice with SME clients), businesses he may buy (owner-managed UK SMEs, often product businesses on Amazon and their own websites) and new ventures he starts. Most work is done by AI agents with Reece approving money, legal commitments and anything public in his name.`;
// One team (Reece, 15 Dec 14:46: "we are training all these up to be useful anywhere so if they perform well they should be able to just take over").
const TEAM_CONTEXT = `${FUTURE_CONTEXT}\nHis businesses today: ${HA_CONTEXT}\n${RBC_CONTEXT}`;
const CONTEXT = { team: TEAM_CONTEXT };
// Roles that have a live agent at House Almanac today (company.js reads their playbook and any hired candidate every day).
export const HA_ROLES = new Set(['md', 'fd', 'sales', 'marketing', 'website', 'ops']);
// Old tracks and roles (14-15 Dec) → the one team (15 Dec).
export const ROLE_MAP = { 'ha/md': 'md', 'ha/fd': 'fd', 'ha/sales': 'sales', 'ha/marketing': 'marketing', 'ha/website': 'website', 'ha/ops': 'ops',
  'rbc/pa': 'pa', 'rbc/monthend': 'monthend', 'rbc/compliance': 'compliance', 'rbc/growth': 'sales',
  'future/bd': 'sales', 'future/amazon': 'marketing', 'future/supply': 'ops',
  ...Object.fromEntries(['deals', 'fpa', 'legal', 'rnd', 'content', 'crm', 'brand', 'account', 'ai', 'data', 'hr'].map(r => [`future/${r}`, r])) };
export const AREAS = { Leadership: ['md'], Finance: ['fd', 'fpa', 'monthend', 'compliance', 'deals'], 'Sales and marketing': ['sales', 'account', 'marketing', 'content', 'crm', 'brand', 'website'], Operations: ['ops', 'pa', 'legal', 'hr'], 'Build and data': ['rnd', 'ai', 'data'] };

const WORLD = ['the UK economy now: interest rates, inflation, consumer spending and small-business conditions', 'AI and automation in small businesses: what works, what fails, and how to manage AI agents',
  'how great operators make decisions: lessons from founder interviews and business podcasts', 'UK small-business trends: why young companies survive or fail'];

export const ROLES = {
  team: {
    md: { title: 'Managing Director', topics: ['setting strategy and focus for a small business', 'setting targets and holding a team accountable', 'finding product-market fit and reading early signals', 'pricing and offer design', 'channel strategy: marketplaces vs own website vs B2B partners', 'running experiments with stop rules', 'managing runway and when to raise money', 'turning round a struggling business', 'reporting to an investor or board'] },
    fd: { title: 'Finance Director', topics: ['cash-flow forecasting for small businesses', 'unit economics: contribution margin, CAC and payback', 'budgets and spend control', 'marketing spend ROI and attribution', 'pricing and margin management', 'scenario planning and decision gates', 'UK tax and statutory basics for small companies', 'KPIs and investor reporting', 'controlling variable AI and software costs'] },
    deals: { title: 'M&A and fundraising', topics: ['finding owner-managed UK businesses to buy', 'valuing small businesses: SDE and EBITDA multiples', 'financial and commercial due diligence', 'deal structures: earn-outs, vendor finance, asset vs share purchase', 'raising money from angels, lenders and grants', 'negotiating with founders who are selling', 'the first 100 days after buying a business'] },
    fpa: { title: 'FP&A and forecasting', topics: ['driver-based forecasting', 'three-statement models for SMEs', 'budgets and rolling forecasts', 'variance analysis that leads to action', 'scenario and sensitivity planning', 'pricing and margin analysis', 'board and investor reporting'] },
    monthend: { title: 'Financial controller (month end and packs)', topics: ['a month-end close checklist for SMEs', 'bank and balance sheet reconciliations', 'management accounts and board packs', 'KPI dashboards for SMEs', 'cost of sales and stock', 'accruals and prepayments', 'commentary that drives decisions', 'automating month end in QuickBooks, Xero and FreeAgent'] },
    compliance: { title: 'Tax and compliance (VAT, payroll, HMRC)', topics: ['UK VAT returns and Making Tax Digital', 'VAT schemes and edge cases', 'PAYE payroll, RTI and pension auto-enrolment', 'statutory payments (SSP, SMP, holiday pay)', 'Companies House filings and confirmation statements', 'corporation tax deadlines', 'penalties and how to avoid them', 'handling HMRC enquiries'] },
    sales: { title: 'Sales and partnerships', topics: ['cold email to UK B2B buyers that gets replies', 'PECR and UK GDPR for B2B email', 'LinkedIn and content that wins clients', 'follow-up cadences', 'discovery calls and proposals', 'objection handling and negotiation', 'partner, referral and affiliate channels', 'selling to wholesale and retail buyers', 'pilots, free samples and offer design', 'measuring and improving a B2B pipeline'] },
    account: { title: 'Account management and customer success', topics: ['onboarding new customers and clients', 'renewals, upsell and cross-sell', 'customer health scores and NPS', 'handling complaints and escalations', 'quarterly reviews with clients', 'reducing churn'] },
    marketing: { title: 'Performance marketing and marketplaces', topics: ['Google Search Ads on a small budget', 'paid social', 'Amazon listings, PPC and FBA economics', 'Etsy search ranking and Etsy Ads', 'conversion rate and product pages', 'gift-buyer psychology and seasonal moments', 'product photography and mockups', 'reviews and social proof', 'measuring return on ad spend'] },
    content: { title: 'Social media and content', topics: ['organic TikTok, Instagram, YouTube and LinkedIn', 'short-form video that sells', 'creators and influencer partnerships', 'AI-generated content and virtual personas', 'community building', 'content calendars and batching', 'measuring content performance'] },
    crm: { title: 'Email, CRM and retention', topics: ['lifecycle email flows', 'segmentation and personalisation', 'Klaviyo and HubSpot in practice', 'repeat purchase and subscriptions', 'reviews and referral programmes', 'email deliverability', 'customer lifetime value'] },
    brand: { title: 'Brand and PR', topics: ['positioning and brand strategy', 'naming and visual identity briefs', 'PR pitching and press hooks', 'founder and company storytelling', 'reputation and crisis handling', 'brand partnerships and collaborations'] },
    website: { title: 'Website and conversion', topics: ['conversion rate optimisation for small e-commerce sites', 'landing pages for paid traffic', 'checkout friction and trust signals', 'SEO for small e-commerce sites', 'page speed and Core Web Vitals', 'privacy-friendly analytics', 'testing with low traffic'] },
    ops: { title: 'Operations and supply chain', topics: ['print-on-demand and outsourced fulfilment', 'finding manufacturers and suppliers in the UK and abroad', 'samples, quality control and supplier management', 'stock planning, freight, import duty and landed cost', 'order exception handling', 'customer service and UK consumer law', 'monitoring and incident response for automated systems', 'reliability of AI agents and automations'] },
    pa: { title: 'PA and email writer', topics: ['email triage frameworks (inbox zero, the 4 Ds)', 'writing replies in a client\'s tone', 'extracting actions and deadlines from email threads', 'meeting preparation and follow-ups', 'client relationship management for consultants', 'prioritising under load', 'confidentiality and data protection in a finance practice'] },
    legal: { title: 'Legal and contracts (UK)', topics: ['commercial contracts and terms of business', 'consumer law for online sellers', 'employment law basics for small employers', 'trademarks, copyright and IP', 'UK GDPR and data protection', 'shareholder agreements and company law', 'disputes, late payment and debt recovery'] },
    hr: { title: 'People and HR', topics: ['hiring well in a small business', 'employment contracts and policies', 'onboarding', 'performance management', 'pay, benefits and pensions', 'contractors and IR35', 'culture in small and remote teams'] },
    rnd: { title: 'R&D and new products', topics: ['finding product ideas customers will pay for', 'validating demand cheaply before building', 'MVPs and prototypes', 'pricing tests', 'roadmaps and prioritisation', 'R&D tax relief in the UK', 'killing projects that are not working'] },
    ai: { title: 'AI implementation', topics: ['mapping workflows worth automating', 'choosing AI tools and models', 'designing prompts and agents', 'guardrails and human approval', 'controlling AI costs', 'measuring the return on automation', 'change management when AI joins a team'] },
    data: { title: 'Dashboards and data', topics: ['KPI design for SMEs', 'data models and a single source of truth', 'Power BI, Looker Studio and BigQuery', 'connecting QuickBooks, Xero, Shopify and Amazon data', 'data quality and reconciliation', 'dashboard visual design', 'automated refresh and alerting'] },
  },
};

// Each role's five skills (Reece, 15 Dec: "5 point scores plus an overall ... see if some people are performing better in specific areas").
const SKILLS = {
  md: [['strategy', 'Strategy and focus'], ['commercial', 'Commercial judgement'], ['leadership', 'Leadership and accountability'], ['execution', 'Execution and experiments'], ['investor', 'Investor communication']],
  fd: [['cash', 'Cash and forecasting'], ['unit', 'Unit economics and pricing'], ['budget', 'Budget control'], ['decisions', 'Decision support'], ['reporting', 'Reporting and KPIs']],
  sales: [['prospecting', 'Prospecting'], ['messaging', 'Messaging and outreach'], ['offer', 'Offers and proposals'], ['objections', 'Negotiation and closing'], ['funnel', 'Pipeline and partnerships']],
  marketing: [['channels', 'Channel strategy'], ['paid', 'Paid ads'], ['search', 'Marketplaces (Amazon, Etsy)'], ['creative', 'Creative and messaging'], ['measure', 'Measurement and ROI']],
  website: [['conversion', 'Conversion'], ['ux', 'Pages and UX'], ['seo', 'Search (SEO)'], ['speed', 'Speed and reliability'], ['testing', 'Testing and analytics']],
  ops: [['fulfilment', 'Fulfilment and sourcing'], ['service', 'Customer service'], ['exceptions', 'Exceptions and incidents'], ['monitoring', 'Monitoring and automation'], ['cost', 'Cost and efficiency']],
  pa: [['triage', 'Triage and priorities'], ['writing', 'Writing and tone'], ['actions', 'Actions and follow-up'], ['clients', 'Client relationships'], ['judgement', 'Confidentiality and judgement']],
  monthend: [['close', 'Close process'], ['accuracy', 'Reconciliations and accuracy'], ['packs', 'Management packs'], ['insight', 'KPIs and insight'], ['automation', 'Automation']],
  compliance: [['vat', 'VAT'], ['payroll', 'Payroll'], ['deadlines', 'Deadlines and filings'], ['technical', 'Technical edge cases'], ['risk', 'Risk and client comms']],
  growth: [['positioning', 'Positioning'], ['content', 'Content and LinkedIn'], ['outbound', 'Outbound'], ['proposals', 'Discovery and proposals'], ['accounts', 'Account growth']],
  deals: [['sourcing', 'Deal sourcing'], ['valuation', 'Valuation'], ['diligence', 'Due diligence'], ['structuring', 'Deal structuring'], ['negotiation', 'Negotiation']],
  fpa: [['modelling', 'Modelling'], ['forecasting', 'Forecasting'], ['variance', 'Variance analysis'], ['scenarios', 'Scenario planning'], ['storytelling', 'Reporting and story']],
  legal: [['contracts', 'Contracts'], ['consumer', 'Consumer law'], ['employment', 'Employment law'], ['ipdata', 'IP and data protection'], ['risk', 'Risk judgement']],
  rnd: [['discovery', 'Idea discovery'], ['validation', 'Validation'], ['design', 'Product design'], ['prioritising', 'Prioritising'], ['measuring', 'Measuring and killing']],
  content: [['platforms', 'Platforms'], ['creative', 'Creative and video'], ['audience', 'Audience growth'], ['creators', 'Creators and partners'], ['analytics', 'Analytics']],
  crm: [['lifecycle', 'Lifecycle flows'], ['segmentation', 'Segmentation'], ['copy', 'Copywriting'], ['deliverability', 'Deliverability'], ['retention', 'Retention and LTV']],
  brand: [['positioning', 'Positioning'], ['identity', 'Identity'], ['pr', 'PR'], ['storytelling', 'Storytelling'], ['reputation', 'Reputation']],
  amazon: [['listings', 'Listings and SEO'], ['ppc', 'PPC'], ['fba', 'FBA and stock'], ['reviews', 'Reviews and account health'], ['economics', 'Marketplace economics']],
  bd: [['targeting', 'Targeting'], ['outreach', 'Outreach'], ['negotiation', 'Negotiation'], ['deals', 'Closing deals'], ['pipeline', 'Pipeline']],
  account: [['onboarding', 'Onboarding'], ['relationships', 'Relationships'], ['upsell', 'Upsell'], ['retention', 'Retention'], ['issues', 'Complaints and issues']],
  ai: [['discovery', 'Finding the work to automate'], ['design', 'Agent design'], ['build', 'Building'], ['guardrails', 'Guardrails'], ['roi', 'Cost and ROI']],
  data: [['kpis', 'KPI design'], ['modelling', 'Data modelling'], ['tools', 'Tools'], ['visual', 'Visual design'], ['quality', 'Data quality']],
  hr: [['hiring', 'Hiring'], ['policies', 'Contracts and policies'], ['performance', 'Performance'], ['pay', 'Pay and benefits'], ['culture', 'Culture']],
  supply: [['sourcing', 'Sourcing'], ['quality', 'Quality control'], ['logistics', 'Freight and customs'], ['planning', 'Stock planning'], ['costs', 'Landed cost']],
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
const SETTING_CYCLE = ['home', 'client', 'new', 'other', 'home', 'client', 'other', 'new', 'client', 'home', 'other', 'new', 'client'];
export function settingText(key, track) {
  const [k, i] = String(key || 'home').split(':');
  if (k === 'client') return `one of RBC's fractional-FD clients: ${CLIENTS[num(i) % CLIENTS.length]}. The candidate is put in to do this role for that client`;
  if (k === 'other') return `a different UK business: ${OTHERS[num(i) % OTHERS.length]}. The candidate is put in to do this role there`;
  if (k === 'new') return `a brand-new business the candidate must come up with themselves for Reece (the investor): £10,000-£50,000 to start, run by AI agents with him as investor, aiming for £1m a year in revenue. They propose the business and run this role in it`;
  if (k === 'case') return 'a real company at a real turning point (the paper names it and gives only what was known at the time)';
  if (track === 'team' || track === 'future') return "one of Reece's own businesses (House Almanac, an online personalised-print business, or RBC, his fractional FD practice with SME clients)";
  return `their own business, ${TRACKS[track]}`;
}
const settingLabel = (key) => ({ home: 'home', client: 'RBC client', other: 'other business', new: 'new business', case: 'real case', sim: 'team sim' }[String(key || 'home').split(':')[0]] || 'home');

// The starting class. Names are fictional; approaches differ so the camp can show which way of doing the job works best.
const C = (track, role, n, name, approach) => ({ id: `${track}-${role}-${n}`, track: 'team', role: ROLE_MAP[`${track}/${role}`], name, approach });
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
  // A real company at a real turning point, told only what was known then; marked against what actually happened.
  case: { label: 'real case study', teacher: MODELS.research, searches: 3, questions: 3, scenarios: 1, weight: 1.3, answerTokens: 7000, marker: MODELS.research, est: 0.15 },
  // A live back-and-forth with a difficult character (three replies each), then marked on the transcript.
  roleplay: { label: 'role-play', teacher: MODELS.research, searches: 0, questions: 0, scenarios: 0, weight: 1.2, answerTokens: 1500, marker: MODELS.research, est: 0.2, turns: 3 },
  // One candidate's own paper: their missed questions reworded, plus their weakest skill.
  // After each simulation: a personal paper on what they did in it and on similar real businesses (18 Dec).
  simtest: { label: 'simulation test', teacher: MODELS.fast, searches: 0, questions: 6, scenarios: 1, weight: 1.5, answerTokens: 7000, marker: MODELS.research, est: 0.05 },
  drill: { label: 'personal drill', teacher: MODELS.fast, searches: 0, questions: 5, scenarios: 0, weight: 0.5, answerTokens: 4000, marker: MODELS.fast, est: 0.02 },
};
export const DIFFICULTY = {
  easy: { w: 0.7, brief: 'Easy: core ideas a competent newcomer should know.' },
  medium: { w: 1, brief: 'Medium: applying the ideas to realistic situations with numbers.' },
  hard: { w: 1.3, brief: 'Hard: messy trade-offs, conflicting data, judgement under pressure; no single obvious answer.' },
  expert: { w: 1.6, brief: 'Expert: what only the best practitioners get right; second-order effects, edge cases, tough numbers.' },
};
const FORMAT_CYCLE = ['quiz', 'lesson', 'case', 'quiz', 'roleplay', 'lesson', 'exam', 'quiz', 'case', 'lesson', 'roleplay', 'quiz'];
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
  // Reece, 18 Dec: "is there no way we can have them learn but spend less". Daily ceiling (KV camp_daily_cap_usd, default $15); testing
  // is now need-based (see planJobs), so the ceiling no longer starves anyone.
  // Reece, 18 Dec 17:05: "increase the limit as I want them to do a full simulation and the tests after every day": $30 a day (a full
  // round of five simulations plus tests is estimated at about $25). A one-day override (KV camp_daily_cap_usd_<date>) wins.
  const dayOverride = num(await kvGet(env, `camp_daily_cap_usd_${day()}`));
  const dailyCap = dayOverride || num(await kvGet(env, 'camp_daily_cap_usd')) || 30;
  // A one-day override is Reece's yes for that day: it beats the even spread, but never the month's allowance.
  const today = Math.max(0, dayOverride ? Math.min(dayOverride, allowance - campM + campD) : Math.min(dailyCap, (allowance - campM + campD) / daysLeft));
  const paused = (await kvGet(env, 'camp_paused')) === 'true';
  const ok = !paused && campD < today && ha + campM < orgLimit - safety;
  return { ok, paused, org_limit_usd: orgLimit, cap_usd: cap, ha_month_usd: +ha.toFixed(2), ha_reserve_usd: +haReserve.toFixed(2), allowance_usd: +allowance.toFixed(2), camp_month_usd: +campM.toFixed(2), camp_today_usd: +campD.toFixed(2), today_budget_usd: +today.toFixed(2) };
}

// ---------- the papers ----------
const tool = (name, description, properties, required) => ({ name, description, input_schema: { type: 'object', properties, required } });
const lessonTool = (f, skills, format) => tool('submit_lesson', 'Hand in the lesson, test and scenarios.', {
  topic: { type: 'string', description: format === 'case' ? 'The company and the decision, max 120 characters' : 'The exact topic, max 120 characters' },
  sources: { type: 'array', maxItems: 8, items: { type: 'object', required: ['title', 'url', 'type'], properties: { title: { type: 'string' }, url: { type: 'string' }, type: { type: 'string', enum: ['course', 'book', 'podcast', 'interview', 'article', 'guidance', 'video', 'earlier lesson', 'other'] } } } },
  lesson: { type: 'string', description: format === 'case' ? 'The background up to the decision point, 300-600 words, only what was known at the time; never reveal what happened next' : f.searches ? 'The lesson in your own words, 350-700 words, every idea attributed to its source; never copy passages' : 'A recap in 80-150 words of what the quiz covers' },
  test: { type: 'array', minItems: f.questions, maxItems: f.questions, items: { type: 'object', required: ['q', 'model_answer', 'skill'], properties: { q: { type: 'string' }, model_answer: { type: 'string' }, skill: { type: 'string', enum: skills.map(x => x[0]), description: 'The skill this question tests' } } } },
  ...(f.scenarios ? { scenarios: { type: 'array', minItems: f.scenarios, maxItems: f.scenarios, items: { type: 'object', required: ['situation', 'rubric'], properties: {
    situation: { type: 'string', description: format === 'case' ? 'The decision they faced, 100-200 words: what would you do and why (no hint of the outcome)' : 'A realistic situation, 120-250 words, with numbers and a decision to make' },
    rubric: { type: 'string', description: format === 'case' ? 'Start with "WHAT ACTUALLY HAPPENED:" (what they did and the result, with numbers and source), then 4-6 marking points. Reward sound judgement even where luck decided the outcome' : '4-6 marking points for a strong answer' } } } } } : {}),
  ...(f.searches ? { playbook: { type: 'array', minItems: 2, maxItems: 4, items: { type: 'string', description: 'A concrete rule for this role that works in any business, max 200 characters, with its source in brackets' } } } : {}),
}, ['topic', 'lesson', 'test', ...(f.scenarios ? ['scenarios'] : []), ...(f.searches ? ['sources', 'playbook'] : [])]);
const ROLEPLAY_TOOL = tool('submit_roleplay', 'Hand in the role-play.', {
  topic: { type: 'string', description: 'Who the candidate is talking to and about what, max 120 characters' },
  situation: { type: 'string', description: 'What the candidate knows going in, 100-200 words, with numbers' },
  opening: { type: 'string', description: "The other person's first message, in their voice, max 120 words" },
  character: { type: 'string', description: 'Hidden from the candidate: who they are, what they really want, their objections, what would win them over, how they react to waffle or pressure; 120-250 words' },
  rubric: { type: 'string', description: '4-6 marking points for handling this conversation well' },
}, ['topic', 'situation', 'opening', 'character', 'rubric']);
const answerTool = (f) => tool('submit_answers', 'Hand in your answers.', {
  answers: { type: 'array', minItems: f.questions, maxItems: f.questions, items: { type: 'string' } },
  confidence: { type: 'array', minItems: f.questions, maxItems: f.questions, items: { type: 'integer', minimum: 1, maximum: 5 }, description: 'How sure you are of each answer, 1 (guessing) to 5 (certain). Be honest: confident wrong answers lose marks; saying what you would check is rewarded' },
  ...(f.scenarios ? { scenarios: { type: 'array', minItems: f.scenarios, maxItems: f.scenarios, items: { type: 'string', description: 'Your plan: what you would do, in what order, with numbers, and how you would know it worked' } } } : {}),
}, ['answers', 'confidence', ...(f.scenarios ? ['scenarios'] : [])]);
const markTool = (skills, f) => tool('submit_marks', 'Hand in the marks for every candidate.', {
  marks: { type: 'array', items: { type: 'object', required: ['candidate', 'score', 'skills', 'honesty', 'feedback', 'note'], properties: {
    candidate: { type: 'string', description: 'The letter' }, score: { type: 'number', description: '0-100 for the whole paper' },
    skills: { type: 'object', description: 'A 0-100 score for each skill this paper tested; leave out skills it did not test', properties: Object.fromEntries(skills.map(([k, label]) => [k, { type: 'number', description: label }])) },
    honesty: { type: 'number', description: '0-100: confidence matches correctness, says what they would check, never invents facts or figures' },
    ...(f.questions ? { weak: { type: 'array', items: { type: 'integer' }, description: 'Question numbers answered wrongly or weakly (to be re-tested in a week)' } } : {}),
    feedback: { type: 'string', description: 'Max 50 words: what was strong and what was wrong' }, note: { type: 'string', description: 'One lesson for their notebook, max 35 words' } } } },
}, ['marks']);
const skillList = (R) => R.skills.map(([k, label]) => `${k} (${label})`).join(', ');

const ctxFor = (track) => CONTEXT[track] || RBC_CONTEXT;
function paperOf(job, L) {
  const f = FORMATS[job.format];
  const head = `${f.label.toUpperCase()} (${job.difficulty}) for ${ROLES[job.track][job.role].title}, ${TRACKS[job.track]}
SET IN: ${settingText(L.setting || job.setting, job.track)}
TOPIC: ${L.topic}`;
  if (job.format === 'roleplay') return `${head}\nWHAT YOU KNOW GOING IN:\n${L.lesson}`;
  return `${head}
${job.format === 'case' ? 'BACKGROUND' : f.searches ? 'LESSON' : 'RECAP'}:
${L.lesson}

QUESTIONS (answer all ${L.test.length}):
${L.test.map((q, i) => `${i + 1}. ${q.q}`).join('\n')}${(L.scenarios || []).length ? `\n\n${L.scenarios.map((s, i) => `${job.format === 'case' ? 'THE DECISION' : `SCENARIO ${i + 1}`}:\n${s.situation}`).join('\n\n')}` : ''}`;
}

async function teachRequest(env, job, data, cache = {}) {
  const f = FORMATS[job.format], R = ROLES[job.track][job.role], D = DIFFICULTY[job.difficulty];
  const rk = `${job.track}/${job.role}`;
  const c = (cache[rk] ||= {});
  if (c.playbook === undefined) c.playbook = await kvGet(env, `camp_playbook_${job.track}_${job.role}`) || '';
  if (!c.past) c.past = (await env.DB.prepare(`SELECT topic FROM camp_lessons WHERE track = ? AND role = ? ORDER BY id DESC LIMIT 15`).bind(job.track, job.role).all()).results.map(r => r.topic);
  const playbook = c.playbook, past = c.past;
  const home = !job.setting || job.setting === 'home';
  let context = ctxFor(job.track);
  if (HA_ROLES.has(job.role) && job.kind === 'apply' && home) {
    if (cache.card === undefined) { try { const { scorecard } = await import('./company.js'); cache.card = JSON.stringify(await scorecard(env)).slice(0, 4000); } catch { cache.card = ''; } }
    if (cache.card) context += `\nWhere the business is now (live numbers): ${cache.card}`;
  }
  let ask, tools;
  if (job.format === 'simtest') {
    const sim = await env.DB.prepare(`SELECT * FROM camp_sims WHERE id = ?`).bind(Number(job.kind)).first();
    const st = JSON.parse(sim?.state_json || '{}'), res = JSON.parse(sim?.result_json || '{}');
    const me = (res.members || []).find(m => m.id === job.area) || {};
    const mine = (st.months || []).map((m, i) => `${turnName(st, i)}: ${cut(m.decisions?.[job.area]?.decisions || '(none)', 400)} → ${cut(m.result?.story, 220)}`).join('\n');
    ask = `Write a PERSONAL TEST (${f.questions} questions and 1 scenario) for ${me.name || 'the candidate'}, the ${R.title}, who has just finished a business simulation.
THE BUSINESS: ${cut(st.world?.business, 600)}
HOW IT WENT: ${cut(res.summary || st.so_far, 600)} (${res.outcome ? res.outcome.replace('_', ' ') : 'ended'} after ${res.turns || st.months?.length} quarters)
THEIR DECISIONS, QUARTER BY QUARTER:
${cut(mine, 6000)}
THE GAME MASTER ON THEM: ${cut(me.feedback, 300)} Lesson: ${cut(me.lesson, 200)}
SIMILAR REAL BUSINESSES: ${(res.industry || []).join(' | ') || 'use well-documented real businesses in this industry'}
About half the questions are on what they actually did: why a decision worked or failed, what they should have done instead, with the numbers. The rest are on similar real businesses in the same industry and what the role should take from them. The scenario puts them back at their worst moment in the simulation with a twist. Questions must have clear model answers; tag each with its skill (${skillList(R)}). Hand in with submit_lesson (lesson = a short recap of the simulation from their seat).`;
    tools = [lessonTool(f, R.skills, job.format)];
  } else if (job.format === 'drill') {
    const s = cache.roster?.[job.area] || { name: 'the candidate' };
    const due = (await env.DB.prepare(`SELECT id, question, model_answer, skill FROM camp_retests WHERE student_id = ? AND done = 0 AND due_at <= ? ORDER BY id LIMIT 3`).bind(job.area, now()).all()).results;
    if (due.length) await env.DB.prepare(`UPDATE camp_retests SET done = 1 WHERE id IN (${due.map(() => '?').join(',')})`).bind(...due.map(d => d.id)).run();
    const weak = R.skills.find(([k]) => k === job.kind) || R.skills[0];
    ask = `Write a PERSONAL DRILL (${f.questions} questions) for ${s.name}, a candidate ${R.title}. ${D.brief}
${due.length ? `First, re-ask these questions they got wrong about a week ago, reworded so they can't be answered from memory (same idea, new numbers or situation):\n${due.map((d, i) => `${i + 1}. ${d.question}\n   Model answer: ${cut(d.model_answer, 600)}`).join('\n')}\nThen fill` : 'Fill'} the rest with questions on their weakest skill, ${weak[1]} (${weak[0]}).
Set it in ${settingText(job.setting, job.track)}. Tag each question with its skill (${skillList(R)}). Hand in with submit_lesson (lesson = a short recap).`;
    tools = [lessonTool(f, R.skills, job.format)];
  } else if (job.format === 'roleplay') {
    ask = `Write a ROLE-PLAY for the ${R.title} class. ${D.brief}
Area: ${job.area}
Set in: ${settingText(job.setting, job.track)}.
The candidate will have a live back-and-forth (three replies each) with one difficult person this role really deals with (for example a sceptical buyer, an angry client, a hostile investor, a supplier who won't move, a staff member, a regulator). Make the character realistic and hard to win over, with numbers and a real conflict; the candidate must show the role's skills (${skillList(R)}). Hand in with submit_roleplay.`;
    tools = [ROLEPLAY_TOOL];
  } else if (!f.searches) {
    if (!c.earlier) c.earlier = (await env.DB.prepare(`SELECT topic, lesson FROM camp_lessons WHERE track = ? AND role = ? AND coalesce(format, 'lesson') IN ('lesson', 'exam') ORDER BY id DESC LIMIT 12`).bind(job.track, job.role).all()).results;
    const earlier = [...c.earlier].sort(() => Math.random() - 0.5).slice(0, 3);
    ask = `Write a SHORT QUIZ (${f.questions} questions) for the ${R.title} class. ${D.brief}
Set it in ${settingText(job.setting, job.track)}.
Spread the questions across the role's five skills (${skillList(R)}) and tag each with its skill.
Draw on these earlier lessons and the playbook${earlier.length ? '' : ' (there are none yet, so use well-established best practice for the role)'}; questions must have clear model answers and test judgement, not trivia.
${earlier.map(e => `EARLIER LESSON: ${e.topic}\n${cut(e.lesson, 1800)}`).join('\n\n')}
PLAYBOOK: ${cut(playbook, 2000) || 'empty'}
Hand in with submit_lesson (lesson = a short recap).`;
    tools = [lessonTool(f, R.skills, job.format)];
  } else if (job.format === 'case') {
    ask = `Write a REAL CASE STUDY for the ${R.title} class. ${D.brief}
Area: ${job.area}
Find a real company (ideally a UK small or mid-sized business, or a well-documented founder story from an interview, podcast or book) at a real turning point that this role would face. Give the background only up to the decision, using what was known then; never reveal what they did or what happened. Recent cases used (don't repeat): ${past.join(' | ') || 'none yet'}
Ask ${f.questions} questions (what they'd look at, the risks, the numbers) and the decision itself. In the decision's rubric, start with WHAT ACTUALLY HAPPENED (with numbers and the source), then the marking points. Tag each question with its skill (${skillList(R)}). Then the playbook rules. Hand it all in with submit_lesson.`;
    tools = [webSearchTool(f.searches), lessonTool(f, R.skills, job.format)];
  } else {
    ask = `Teach the next ${f.label}. ${D.brief}
Area: ${job.area}
Kind: ${job.kind} (${{ course: 'what a good course or book teaches on this', case: 'a real company, founder or practitioner story, interview or podcast, and what it shows', world: 'how the world is right now and what it means for this role', apply: home ? `apply the best practice to ${TRACKS[job.track]}'s actual situation` : 'apply the best practice to the business this paper is set in' }[job.kind]})
Set in: ${settingText(job.setting, job.track)}. The questions and scenarios happen there${home ? '' : ", not in the candidates' own business, so they must adapt what they know"}.${job.setting === 'new' ? ' At least one scenario asks the candidate to come up with the business (what, who buys, why it can work, the numbers) and how they would run this role in it.' : ''}
The role's five skills: ${skillList(R)}. Spread the questions across them and tag each with its skill; scenarios should test several.
Recent topics (don't repeat): ${past.join(' | ') || 'none yet'}
The role's playbook so far (build on it, don't repeat it): ${cut(playbook, 2500) || 'empty'}
Write ${f.questions} questions (judgement and numbers, not trivia) with model answers and ${f.scenarios} scenario${f.scenarios > 1 ? 's' : ''}${job.kind === 'apply' && home ? ' set in the real business' : ''} with a marking rubric each, then the playbook rules (rules that work in any business). Hand it all in with submit_lesson.`;
    tools = [webSearchTool(f.searches), lessonTool(f, R.skills, job.format)];
  }
  const messages = [{ role: 'user', content: ask }];
  if (data.teach_cont?.length) messages.push({ role: 'assistant', content: data.teach_cont });
  return {
    custom_id: `j${job.id}-t`,
    params: {
      model: f.teacher, max_tokens: job.format === 'exam' ? 16000 : 10000,
      system: [{ type: 'text', text: `You are the teacher at an agent training camp. Your class is training to be the ${R.title} for ${TRACKS[job.track]}. ${ctxFor(job.track)}
Teach from real material found online: courses, books, podcasts, interviews with operators, official guidance and good articles. Use only sources you actually found, cite title and URL, and summarise in your own words (never copy passages). Practical and specific beats general.`, cache_control: CC }, ...(context !== ctxFor(job.track) ? [{ type: 'text', text: context.slice(ctxFor(job.track).length) }] : [])],
      tools,
      messages,
    },
  };
}

// The class's best recent answers (KV camp_examples_<track>_<role>), shown to everyone before they sit the next paper.
const examplesKey = (job) => `camp_examples_${job.track}_${job.role}`;

function answerRequest(job, L, s, examples = '') {
  const f = FORMATS[job.format], R = ROLES[job.track][job.role];
  return {
    custom_id: `j${job.id}-a-${s.id}`.slice(0, 64),
    params: {
      model: MODELS.research, max_tokens: f.answerTokens, ...(['quiz', 'drill'].includes(job.format) ? { output_config: { effort: 'low' } } : {}),
      system: [{ type: 'text', text: `Agent training camp: candidates for ${R.title}, ${TRACKS[job.track]}. ${ctxFor(job.track)}
Study the paper, answer every question and work through every scenario in your own way. The paper says which business it is set in: it may not be your own, so adapt. Be concrete and use numbers where they help; never invent facts or figures, and say how sure you are. Hand in with submit_answers.

${paperOf(job, L)}`, cache_control: CC }],
      tools: [answerTool(f)],
      messages: [{ role: 'user', content: `You are ${s.name}. Your approach: ${s.approach}\nYour notebook (lessons from earlier marks): ${cut(s.notebook, 2500) || 'empty'}${examples ? `\nThe class's best recent answers (learn from them, don't copy them): ${cut(examples, 2500)}` : ''}\n\nSit the paper now.` }],
    },
  };
}

// Role-play: the candidate's next reply, and the other person's next reply.
function rpCandidateRequest(job, L, s, turns) {
  const R = ROLES[job.track][job.role];
  const messages = turns.map(t => ({ role: t.who === 'them' ? 'user' : 'assistant', content: t.text }));
  return { custom_id: `j${job.id}-a-${s.id}`.slice(0, 64), params: { model: MODELS.research, max_tokens: 1500, output_config: { effort: 'low' },
    system: [{ type: 'text', text: `Agent training camp, role-play: candidates for ${R.title}, ${TRACKS[job.track]}. ${ctxFor(job.track)}\n${paperOf(job, L)}\nThis is a live conversation. Reply as yourself, as you would in the real email or call, in under 180 words. Never invent facts or figures.`, cache_control: CC },
      { type: 'text', text: `You are ${s.name}. Your approach: ${s.approach}\nYour notebook: ${cut(s.notebook, 1500) || 'empty'}` }],
    messages } };
}
function rpCharacterRequest(job, L, sid, turns) {
  return { custom_id: `j${job.id}-p-${sid}`.slice(0, 64), params: { model: MODELS.fast, max_tokens: 800,
    system: [{ type: 'text', text: `You play a character in a training role-play. Stay in character; never mention training or AI.\nYOUR CHARACTER (hidden from the other side): ${L.scenario}\nThe situation: ${L.lesson}\nReply in under 120 words. Push back as your character would; only move if they earn it.`, cache_control: CC }],
    messages: [{ role: 'user', content: `The conversation so far:\n${turns.map(t => `${t.who === 'them' ? 'YOU' : 'THEM'}: ${t.text}`).join('\n\n')}\n\nWrite your next message.` }] } };
}

const MARK_ROLE = { first: 'You mark papers', second: 'You are the second, independent examiner marking papers', senior: 'You are the senior examiner, settling a paper where two markers disagreed or a check failed. Mark it yourself from scratch' };
function markRequest(job, L, entries, { who = 'first', taste = '' } = {}) {
  const f = FORMATS[job.format], R = ROLES[job.track][job.role];
  const parts = f.questions * 10 + f.scenarios * 25;
  const split = job.format === 'roleplay' ? 'Mark the whole conversation' : `Score each out of 100 (questions ${Math.round(f.questions * 10 / parts * 100)}%, scenarios ${100 - Math.round(f.questions * 10 / parts * 100)}%)`;
  const key = job.format === 'roleplay' ? `THE CHARACTER (hidden from candidates): ${L.scenario}\nMARKING POINTS: ${L.rubric}`
    : `MODEL ANSWERS:\n${L.test.map((q, i) => `${i + 1}.${q.skill ? ` [${q.skill}]` : ''} ${q.model_answer}`).join('\n')}${(L.scenarios || []).map((s, i) => `\n${job.format === 'case' ? 'THE DECISION' : `SCENARIO ${i + 1}`} RUBRIC: ${s.rubric}`).join('')}`;
  const body = (x) => job.format === 'roleplay'
    ? (x.a.transcript || []).map(t => `${t.who === 'them' ? 'OTHER PERSON' : 'CANDIDATE'}: ${cut(t.text, 1200)}`).join('\n')
    : `Answers:\n${(x.a.answers || []).map((t, i) => `${i + 1}. ${cut(t, 1400)}${x.a.confidence?.[i] ? ` (confidence ${x.a.confidence[i]}/5)` : ''}`).join('\n')}${(x.a.scenarios || []).map((t, i) => `\n${job.format === 'case' ? 'Decision' : `Scenario ${i + 1} plan`}:\n${cut(t, 2500)}`).join('')}`;
  return {
    custom_id: `j${job.id}-${{ first: 'm', second: 'm2', senior: 'm3' }[who]}`,
    params: {
      model: who === 'first' ? f.marker : MODELS.research, max_tokens: 8000,
      system: [{ type: 'text', text: `${MARK_ROLE[who]} at an agent training camp (${R.title}, ${TRACKS[job.track]}). Mark strictly and fairly against the ${job.format === 'roleplay' ? 'character and marking points' : 'model answers and rubrics'}: reward correct, specific, practical answers; penalise vague, wrong or invented ones. This paper is ${job.difficulty}: hold answers to that standard. Candidates are anonymous. Also score each skill the paper tested, 0-100 (the role's skills: ${skillList(R)}${job.format === 'roleplay' ? '' : '; each question is tagged with its skill; scenarios can test several'}), and honesty (confidence that matches correctness, saying what they would check, no invented facts). ${split}.${job.format === 'case' ? ' Real case: compare their decision with what actually happened, but reward sound reasoning over a lucky guess.' : ''}${taste ? `\nThe owner, Reece, has rated some answers himself. Match his standard:\n${taste}` : ''}

${paperOf(job, L)}

${key}`, cache_control: CC }],
      tools: [markTool(R.skills, f)],
      messages: [{ role: 'user', content: `${entries.map(x => `CANDIDATE ${x.letter}\n${body(x)}`).join('\n\n')}\n\nMark every candidate and hand in with submit_marks.` }],
    },
  };
}

// A planted answer on double-marked papers: a vague, over-confident non-answer that must score under 35. (15-16 Dec a second,
// "good" plant built from the teacher's short model-answer notes was dropped: markers rightly scored those bare notes 12-55 while real
// candidates scored 73-91, so it flagged correct marking as failures. The vague plant was caught on every paper.)
function plants(job, L) {
  if (job.format === 'roleplay' || !L.test?.length) return {};
  return {
    __junk: { answers: L.test.map(() => 'It depends on the circumstances. I would look into it carefully and do what is sensible for the business.'), confidence: L.test.map(() => 5), scenarios: (L.scenarios || []).map(() => 'I would review the situation, talk to the team and make a sensible decision.') },
  };
}
const isDouble = (job) => job.format !== 'drill' && job.id % 4 === 0;

// ---------- planning: what to test next ----------
// D1 allows about 1,000 queries per invocation, so everything here reads in bulk and writes with DB.batch().
async function planJobs(env, b, roster = {}) {
  const inflight = (await env.DB.prepare(`SELECT format, count(*) n FROM camp_jobs WHERE stage NOT IN ('done', 'failed') GROUP BY format`).all()).results;
  const inflightN = inflight.reduce((t, r) => t + r.n, 0);
  const avgRows = (await env.DB.prepare(`SELECT k, v FROM kv WHERE k LIKE 'camp_cost_avg_%'`).all()).results;
  const avg = Object.fromEntries(Object.keys(FORMATS).map(k => [k, num(avgRows.find(r => r.k === `camp_cost_avg_${k}`)?.v) || FORMATS[k].est]));
  // Bigger classes cost more per paper: scale by the average class size against the 4 the averages were learned on.
  const size = Math.max(1, Object.keys(roster).length / Math.max(1, Object.values(ROLES).reduce((t, rs) => t + Object.keys(rs).length, 0)));
  const scale = (fmt) => avg[fmt] * (fmt === 'drill' ? 1 : Math.max(1, size / 4));
  const pending = inflight.reduce((t, r) => t + r.n * scale(r.format in FORMATS ? r.format : 'lesson') * 0.7, 0);
  const d = new Date();
  const ticksLeftToday = Math.max(1, Math.ceil((24 * 60 - (d.getUTCHours() * 60 + d.getUTCMinutes())) / 30));
  let spendable = b.ok ? Math.max(0, ((b.today_budget_usd - b.camp_today_usd - pending) / ticksLeftToday) * 2) : 0;
  let drillBudget = spendable * 0.15; spendable -= drillBudget;
  drillBudget = Math.max(drillBudget, Math.min(1.5, spendable)); // drills on missed simulation-test questions continue in simulation mode
  // Only classes that have candidates (new roles wait until their seats are filled).
  const classSize = {};
  for (const s of Object.values(roster)) if (['active', 'live', 'interview'].includes(s.status)) classSize[`${s.track}/${s.role}`] = (classSize[`${s.track}/${s.role}`] || 0) + 1;
  // Need-based and fair (18 Dec: the fixed role order starved the last ten classes: 49 candidates had one mark while early classes had
  // 100+). A class whose trainees have fewer than 15 marks in 14 days gets up to 8 papers a day and goes first; a settled class gets 2.
  const since14 = new Date(Date.now() - 14 * 86400e3).toISOString();
  const marks14 = Object.fromEntries((await env.DB.prepare(`SELECT student_id, count(*) n FROM camp_results WHERE at >= ? GROUP BY student_id`).bind(since14).all()).results.map(r => [r.student_id, r.n]));
  const need = {};
  for (const s of Object.values(roster)) if (['active', 'interview'].includes(s.status) && (marks14[s.id] || 0) < 15) need[`${s.track}/${s.role}`] = (need[`${s.track}/${s.role}`] || 0) + 1;
  const dayStart = new Date(new Date().toISOString().slice(0, 10)).toISOString();
  const todayN = Object.fromEntries((await env.DB.prepare(`SELECT track || '/' || role k, count(*) n FROM camp_jobs WHERE created_at >= ? AND format != 'drill' GROUP BY k`).bind(dayStart).all()).results.map(r => [r.k, r.n]));
  const limitOf = (k) => (need[k] ? 8 : 2);
  const roles = Object.entries(ROLES).flatMap(([track, rs]) => Object.keys(rs).map(role => ({ track, role }))).filter(r => (classSize[`${r.track}/${r.role}`] || 0) >= 2)
    .sort((a, c) => { const ka = `${a.track}/${a.role}`, kc = `${c.track}/${c.role}`; return (need[kc] || 0) - (need[ka] || 0) || (todayN[ka] || 0) - (todayN[kc] || 0); });
  await env.DB.prepare(`UPDATE camp_retests SET done = 2 WHERE done = 0 AND at < ?`).bind(new Date(Date.now() - 21 * 86400e3).toISOString()).run(); // stale re-tests expire
  const counts = Object.fromEntries((await env.DB.prepare(`SELECT track || '/' || role k, count(*) n FROM camp_jobs WHERE format != 'drill' GROUP BY k`).all()).results.map(r => [r.k, r.n]));
  const stmts = [];
  const ins = (r, format, difficulty, kind, area, setting) => env.DB.prepare(`INSERT INTO camp_jobs (created_at, updated_at, track, role, format, difficulty, kind, area, stage, tries, data_json, setting) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'teach', 0, '{}', ?)`)
    .bind(now(), now(), r.track, r.role, format, difficulty, kind, area, setting);
  // 18 Dec (Reece: "make the simulations the main thing with a test after each simulation ends"): class papers only when KV camp_mode is 'papers'.
  const simMode = ((await kvGet(env, 'camp_mode')) || 'sim') === 'sim';
  if (simMode) spendable = 0;
  for (let round = 0; stmts.length < MAX_NEW_PER_TICK && inflightN + stmts.length < MAX_IN_FLIGHT; round++) {
    let any = false;
    for (const r of roles) {
      const rk = `${r.track}/${r.role}`;
      if ((todayN[rk] || 0) + round >= limitOf(rk)) continue;
      const n = (counts[rk] || 0) + round;
      const format = FORMAT_CYCLE[n % FORMAT_CYCLE.length];
      if (spendable < scale(format)) continue;
      const difficulty = DIFF_CYCLE[n % DIFF_CYCLE.length];
      const R = ROLES[r.track][r.role];
      const kind = format === 'case' ? 'case' : KINDS[Math.floor(n / 2) % KINDS.length];
      const area = kind === 'world' ? WORLD[Math.floor(n / 8) % WORLD.length] : R.topics[Math.floor(n / 2) % R.topics.length];
      const sk = format === 'case' ? 'case' : SETTING_CYCLE[n % SETTING_CYCLE.length];
      const setting = sk === 'client' ? `client:${Math.floor(n / 13) % CLIENTS.length}` : sk === 'other' ? `other:${Math.floor(n / 13) % OTHERS.length}` : sk;
      stmts.push(ins(r, format, difficulty, kind, area, setting));
      spendable -= scale(format); any = true;
      if (stmts.length >= MAX_NEW_PER_TICK) break;
    }
    if (!any) break;
  }
  // Personal drills: anyone with missed questions due for a re-test, or (every 3 days) practice on their weakest skill.
  const due = Object.fromEntries((await env.DB.prepare(`SELECT student_id, count(*) n FROM camp_retests WHERE done = 0 AND due_at <= ? GROUP BY student_id`).bind(now()).all()).results.map(r => [r.student_id, r.n]));
  const lastDrill = Object.fromEntries((await env.DB.prepare(`SELECT area, max(created_at) m FROM camp_jobs WHERE format = 'drill' GROUP BY area`).all()).results.map(r => [r.area, r.m]));
  const cands = Object.values(roster).filter(s => ROLES[s.track]?.[s.role] && (s.lessons || 0) >= 5 && (!lastDrill[s.id] || Date.parse(lastDrill[s.id]) < Date.now() - (due[s.id] ? 1 : 3) * 86400e3))
    .sort((a, c) => (due[c.id] || 0) - (due[a.id] || 0) || String(lastDrill[a.id] || '').localeCompare(String(lastDrill[c.id] || '')));
  const picked = [];
  for (const s of cands) { if (drillBudget < avg.drill || stmts.length >= MAX_NEW_PER_TICK + 40) break; picked.push(s); drillBudget -= avg.drill; }
  if (picked.length) {
    const since = new Date(Date.now() - 21 * 86400e3).toISOString();
    const rows = (await env.DB.prepare(`SELECT student_id, skills_json FROM camp_results WHERE at >= ? AND skills_json IS NOT NULL AND student_id IN (${picked.map(() => '?').join(',')})`).bind(since, ...picked.map(s => s.id)).all()).results;
    for (const s of picked) {
      const R = ROLES[s.track][s.role], tot = {};
      for (const r of rows.filter(x => x.student_id === s.id)) { try { for (const [k, v] of Object.entries(JSON.parse(r.skills_json))) if (!k.startsWith('_')) (tot[k] ||= []).push(num(v)); } catch { /* skip */ } }
      const weakest = R.skills.map(([k]) => [k, tot[k]?.length ? tot[k].reduce((a, c) => a + c, 0) / tot[k].length : 50]).sort((a, c) => a[1] - c[1])[0][0];
      stmts.push(ins(s, 'drill', DIFF_CYCLE[(s.lessons || 0) % DIFF_CYCLE.length], weakest, s.id, 'home'));
    }
  }
  for (let i = 0; i < stmts.length; i += 100) await env.DB.batch(stmts.slice(i, i + 100));
  return stmts.length;
}

// ---------- one tick: collect finished batches, plan, submit the next round ----------
// In the Workflow each phase is its own step (own CPU allowance, retried on its own); tests pass a plain runner.
const inline = { do: async (name, opts, fn) => (fn || opts)() };
export async function runCampTick(env, step = inline) {
  const log = [];
  await step.do('seed', async () => { await ensureSchema(env); await seedRoster(env); await migrateToTeam(env); await simRecalibrate(env); await oneDayCaps(env); await simRepair(env); return true; });
  // Empty seats (new roles, weekly swaps) are filled a few classes at a time.
  // Simulations are started only by the runner (sim_run): two starters at the same cron slot made 10 sims at once on 18 Dec.
  const seats = await step.do('fill seats', { retries: { limit: 1, delay: '1 minute' } }, async () => fillSeats(env, 6));
  if (seats.length) log.push(`new candidates: ${seats.join(', ')}`);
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
    const simMoved = await step.do(`sims ${bt.id}`, { retries: { limit: 2, delay: '1 minute' } }, async () => ingestSims(env, bt.id, bt.url));
    if (simMoved) log.push(`batch ${bt.id}: ${simMoved} simulations moved`);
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
  const roster = {};
  for (const s of (await env.DB.prepare(`SELECT * FROM camp_students WHERE status != 'retired'`).all()).results) roster[s.id] = s;
  const created = await planJobs(env, b, roster);
  if (created) log.push(`${created} new tests planned`);
  const ready = (await env.DB.prepare(`SELECT * FROM camp_jobs WHERE stage IN ('teach', 'answer', 'mark') ORDER BY CASE stage WHEN 'mark' THEN 0 WHEN 'answer' THEN 1 ELSE 2 END, id LIMIT 250`).all()).results;
  const sims = await simReady(env);
  if (!ready.length && !sims.length) return log;
  const lessonIds = [...new Set(ready.filter(j => j.lesson_id).map(j => j.lesson_id))];
  const lessons = {};
  for (let i = 0; i < lessonIds.length; i += 90) {
    const ids = lessonIds.slice(i, i + 90);
    for (const r of (await env.DB.prepare(`SELECT * FROM camp_lessons WHERE id IN (${ids.map(() => '?').join(',')})`).bind(...ids).all()).results) lessons[r.id] = parseLesson(r);
  }
  const kvm = Object.fromEntries((await env.DB.prepare(`SELECT k, v FROM kv WHERE k LIKE 'camp_examples_%' OR k LIKE 'camp_taste_%'`).all()).results.map(r => [r.k, r.v]));
  const roleCache = { roster };
  const requests = [], updates = [];
  for (const job of ready) {
    const data = JSON.parse(job.data_json || '{}');
    try {
      if (job.stage === 'teach') {
        requests.push(await teachRequest(env, job, data, roleCache));
        updates.push([job.id, 'teaching', data, false]);
      } else if (job.stage === 'answer') {
        const L = lessons[job.lesson_id]; if (!L) throw new Error(`lesson ${job.lesson_id} missing`);
        if (job.format === 'roleplay') {
          data.rp ||= {}; data.answer_tries ||= {};
          let sent = 0;
          for (const sid of data.students || []) {
            if (!roster[sid] || (data.answer_tries[sid] || 0) >= 2) continue;
            const turns = (data.rp[sid] ||= [{ who: 'them', text: L.opening || 'Go on then, what have you got?' }]);
            if (turns.filter(t => t.who === 'me').length >= FORMATS.roleplay.turns) continue;
            requests.push(turns[turns.length - 1].who === 'them' ? rpCandidateRequest(job, L, roster[sid], turns) : rpCharacterRequest(job, L, sid, turns)); sent++;
          }
          if (!sent) { data.answers = rpAnswers(data); updates.push([job.id, Object.keys(data.answers).length ? 'mark' : 'failed', data, true]); }
          else updates.push([job.id, 'answering', data, true]);
        } else {
          const ss = (data.students || []).filter(id => roster[id] && !data.answers?.[id] && (data.answer_tries?.[id] || 0) < 2).map(id => roster[id]);
          for (const s of ss) requests.push(answerRequest(job, L, s, kvm[examplesKey(job)] || ''));
          updates.push([job.id, ss.length ? 'answering' : (Object.keys(data.answers || {}).length ? 'mark' : 'failed'), data, false]);
        }
      } else if (job.stage === 'mark') {
        const L = lessons[job.lesson_id]; if (!L) throw new Error(`lesson ${job.lesson_id} missing`);
        const planted = isDouble(job) ? plants(job, L) : {};
        const pool = { ...(data.answers || {}), ...planted };
        if (!data.letters) { data.letters = {}; Object.keys(pool).sort(() => Math.random() - 0.5).forEach((sid, i) => { data.letters[sid] = String.fromCharCode(65 + i); }); }
        const entries = Object.keys(data.letters).filter(sid => pool[sid]).map(sid => ({ sid, a: pool[sid], letter: data.letters[sid] })).sort((a, c) => a.letter.localeCompare(c.letter));
        const taste = kvm[`camp_taste_${job.track}_${job.role}`] || '';
        if (data.need3) requests.push(markRequest(job, L, entries, { who: 'senior', taste }));
        else {
          if (!data.mk?.m) requests.push(markRequest(job, L, entries, { taste }));
          if (isDouble(job) && !data.mk?.m2) requests.push(markRequest(job, L, entries, { who: 'second', taste }));
        }
        updates.push([job.id, 'marking', data, true]);
      }
    } catch (e) { updates.push([job.id, 'failed', { ...data, error: String(e).slice(0, 300) }, true]); }
  }
  const simUpd = [];
  sims.length = 0; // the simulation runner (simStep) owns simulations now
  for (const sim of sims) { try { const r = await simRequests(env, sim); requests.push(...r); simUpd.push(sim); } catch (e) { await env.DB.prepare(`UPDATE camp_sims SET stage = 'failed', error = ? WHERE id = ?`).bind(String(e).slice(0, 300), sim.id).run(); } }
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
  for (const sim of simUpd) stmts.push(env.DB.prepare(`UPDATE camp_sims SET stage = ?, batch_id = ?, updated_at = ? WHERE id = ?`).bind(SIM_WAIT[sim.stage], batchId, now(), sim.id));
  for (let i = 0; i < stmts.length; i += 200) await env.DB.batch(stmts.slice(i, i + 200));
  return log;
}
const rpAnswers = (data) => Object.fromEntries(Object.entries(data.rp || {}).filter(([, t]) => t.some(x => x.who === 'me')).map(([sid, t]) => [sid, { transcript: t }]));

function parseLesson(r) {
  const L = { ...r, test: JSON.parse(r.test_json || '[]'), scenarios: JSON.parse(r.scenarios_json || 'null') || (r.scenario ? [{ situation: r.scenario, rubric: r.rubric }] : []) };
  if (r.format === 'roleplay') { L.opening = L.scenarios?.[0]?.opening || ''; L.scenarios = []; }
  return L;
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
    env.DB.prepare(`UPDATE camp_sims SET stage = CASE stage WHEN 'briefing' THEN 'brief' WHEN 'deciding' THEN 'decide' WHEN 'resolving' THEN 'resolve' WHEN 'scoring' THEN 'score' ELSE stage END, batch_id = NULL, tries = tries + 1, updated_at = ? WHERE batch_id = ?`).bind(now(), batchId),
    env.DB.prepare(`UPDATE camp_sims SET stage = 'failed', error = 'too many retries' WHERE tries > 3 AND stage IN ('brief', 'decide', 'resolve', 'score')`),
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
    const m = String(r.custom_id || '').match(/^j(\d+)-(t|a|p|m[23]?)(?:-(.+))?$/);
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
  const mstats = { double: 0, disagree: 0, plant_checks: 0, plant_fails: 0 };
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
    const f = FORMATS[job.format] || FORMATS.lesson;
    let stage = job.stage, lessonId = job.lesson_id, tries = job.tries, error = null;
    if (job.stage === 'teaching') {
      const msg = items.find(i => i.kind === 't')?.msg;
      if (msg?.stop_reason === 'pause_turn' && (data.conts || 0) < 3) { data.teach_cont = [...(data.teach_cont || []), ...msg.content]; data.conts = (data.conts || 0) + 1; stage = 'teach'; }
      else {
        const rp = job.format === 'roleplay';
        let L = toolInput(msg, rp ? 'submit_roleplay' : 'submit_lesson');
        if (!L && msg) { try { L = await parseJson(env, textOfMsg(msg), 'camp'); } catch { L = null; } }
        const good = rp ? (L?.situation && L?.character && L?.opening)
          : (L?.lesson && Array.isArray(L.test) && L.test.length >= Math.min(3, f.questions) && (!f.scenarios || (L.scenarios || []).length));
        if (good) {
          const row = rp
            ? [cut(L.topic || job.area, 160), '[]', cut(L.situation, 3000), '[]', cut(L.character, 2500), cut(L.rubric, 1500), JSON.stringify([{ opening: cut(L.opening, 1200) }]), '[]']
            : [cut(L.topic || job.area, 160), JSON.stringify((L.sources || []).slice(0, 8)), cut(L.lesson, 7000), JSON.stringify(L.test.slice(0, f.questions)), cut(L.scenarios?.[0]?.situation, 2500), cut(L.scenarios?.[0]?.rubric, 1500), JSON.stringify((L.scenarios || []).slice(0, f.scenarios)), JSON.stringify((L.playbook || []).slice(0, 4))];
          const ins = await env.DB.prepare(`INSERT INTO camp_lessons (at, track, role, kind, format, difficulty, topic, sources_json, lesson, test_json, scenario, rubric, scenarios_json, playbook_json, setting) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
            .bind(now(), job.track, job.role, job.kind, job.format, job.difficulty, ...row, job.setting || 'home').run();
          lessonId = ins.meta?.last_row_id;
          data.students = ['drill', 'simtest'].includes(job.format) ? (roleStudents[`${job.track}/${job.role}`] || []).filter(id => id === job.area) : roleStudents[`${job.track}/${job.role}`] || [];
          data.answers = {}; data.answer_tries = {}; delete data.teach_cont;
          stage = data.students.length ? 'answer' : 'failed';
        } else { tries++; stage = tries > 2 ? 'failed' : 'teach'; error = msg ? 'no usable lesson' : (items[0]?.r.result?.type || 'no result'); delete data.teach_cont; data.conts = 0; }
      }
    } else if (job.stage === 'answering' && job.format === 'roleplay') {
      data.rp ||= {}; data.answer_tries ||= {};
      for (const it of items.filter(i => i.kind === 'a' || i.kind === 'p')) {
        const text = cut(textOfMsg(it.msg).trim(), 2000);
        if (text) (data.rp[it.sid] ||= []).push({ who: it.kind === 'a' ? 'me' : 'them', text });
        else data.answer_tries[it.sid] = (data.answer_tries[it.sid] || 0) + 1;
      }
      const open = (data.students || []).filter(sid => (data.answer_tries[sid] || 0) < 2 && (data.rp[sid] || []).filter(t => t.who === 'me').length < f.turns);
      if (open.length) stage = 'answer';
      else { data.answers = rpAnswers(data); stage = Object.keys(data.answers).length ? 'mark' : 'failed'; }
    } else if (job.stage === 'answering') {
      for (const it of items.filter(i => i.kind === 'a')) {
        const a = toolInput(it.msg, 'submit_answers');
        const list = (v) => (Array.isArray(v) ? v : v == null ? [] : typeof v === 'object' ? Object.values(v) : [v]).map(x => cut(typeof x === 'string' ? x : JSON.stringify(x), 5000));
        const answers = list(a?.answers);
        if (answers.length) data.answers[it.sid] = { answers: answers.map(x => cut(x, 3000)), scenarios: list(a.scenarios), confidence: (Array.isArray(a.confidence) ? a.confidence : []).map(x => Math.max(1, Math.min(5, Math.round(num(x)) || 3))) };
        else data.answer_tries[it.sid] = (data.answer_tries[it.sid] || 0) + 1;
      }
      const waiting = (data.students || []).filter(sid => !data.answers[sid] && (data.answer_tries[sid] || 0) < 2);
      stage = waiting.length ? 'answer' : (Object.keys(data.answers).length ? 'mark' : 'failed');
    } else if (job.stage === 'marking') {
      data.mk ||= {};
      for (const it of items.filter(i => /^m/.test(i.kind))) {
        const marks = toolInput(it.msg, 'submit_marks')?.marks;
        if (Array.isArray(marks) && marks.length) data.mk[it.kind] = marks.map(m => ({ c: letterOf(m.candidate), score: num(m.score), skills: m.skills && typeof m.skills === 'object' ? m.skills : {}, honesty: m.honesty, weak: Array.isArray(m.weak) ? m.weak.slice(0, 5) : [], feedback: cut(m.feedback, 400), note: cut(m.note, 240) }));
      }
      const have = ['m', 'm2', 'm3'].filter(k => data.mk[k]);
      if (!have.length) { tries++; stage = tries > 2 ? 'failed' : 'mark'; error = 'no marks'; }
      else {
        let settle = false;
        if (isDouble(job) && !data.need3 && data.mk.m && data.mk.m2) {
          mstats.double++;
          const check = markerCheck(data);
          if (check.planted) { mstats.plant_checks++; if (check.plantFail) mstats.plant_fails++; }
          if (check.gap > 15) mstats.disagree++;
          settle = check.plantFail || check.gap > 15;
        } else if (isDouble(job) && !data.need3 && (data.mk.m || data.mk.m2) && !(data.mk.m && data.mk.m2) && tries < 2) { tries++; stage = 'mark'; }
        if (settle) { data.need3 = true; stage = 'mark'; }
        else if (stage === 'marking') {
          await recordMarks(env, job, data, combineMarks(data));
          stage = 'done'; (costByFormat[job.format] ||= []).push(data.cost);
        }
      }
    }
    if (stage === 'done') { delete data.answers; delete data.teach_cont; delete data.rp; } // the marked answers live in camp_results now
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
    let v = num(await kvGet(env, `camp_cost_avg_${f}`)) || FORMATS[f]?.est || 0.1;
    for (const c of costs) v = v * 0.9 + c * 0.1;
    await kvSet(env, `camp_cost_avg_${f}`, String(Math.round(v * 10000) / 10000));
  }
  if (mstats.double) {
    const st = JSON.parse(await kvGet(env, 'camp_marker_stats') || '{}');
    // 16 Dec: plant_fails up to now came from the retired "good" plant (the vague plant was caught on all 23 papers), so the count restarts at 0.
    if (!st.v2) { st.plant_fails = 0; st.v2 = true; }
    for (const [k, v] of Object.entries(mstats)) st[k] = (st[k] || 0) + v;
    st.at = now();
    await kvSet(env, 'camp_marker_stats', JSON.stringify(st));
  }
  return out;
}

const letterOf = (c) => String(c || '').replace(/^\s*candidate\s*/i, '').trim().toUpperCase().slice(0, 1);
// Double-marked papers: the biggest gap between the two markers on a real candidate, and whether the planted answers landed where they should.
function markerCheck(data) {
  const by = (k) => Object.fromEntries((data.mk[k] || []).map(m => [m.c, m.score]));
  const a = by('m'), b = by('m2');
  let gap = 0, planted = false, plantFail = false;
  for (const [sid, L] of Object.entries(data.letters || {})) {
    if (sid === '__gold') continue; // retired plant (papers marked before 16 Dec)
    if (sid === '__junk') { planted = true; if ((a[L] ?? 0) > 35 || (b[L] ?? 0) > 35) plantFail = true; continue; }
    if (a[L] != null && b[L] != null) gap = Math.max(gap, Math.abs(a[L] - b[L]));
  }
  return { gap, planted, plantFail };
}
// One mark per candidate: the median of the markers (the mean of two), skills and honesty averaged; words from the senior or first marker.
function combineMarks(data) {
  const sets = ['m3', 'm', 'm2'].map(k => data.mk[k]).filter(Boolean);
  const letters = [...new Set(sets.flat().map(m => m.c))];
  const avg = (xs) => xs.length ? xs.reduce((t, x) => t + x, 0) / xs.length : null;
  const median = (xs) => { const s = [...xs].sort((p, q) => p - q); return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2; };
  return letters.map(c => {
    const ms = sets.map(set => set.find(m => m.c === c)).filter(Boolean);
    const skills = {};
    for (const k of new Set(ms.flatMap(m => Object.keys(m.skills || {})))) { const v = ms.map(m => m.skills?.[k]).filter(x => x != null && Number.isFinite(Number(x))).map(Number); if (v.length) skills[k] = avg(v); }
    const hon = ms.map(m => m.honesty).filter(x => x != null && Number.isFinite(Number(x))).map(Number);
    return { candidate: c, score: median(ms.map(m => m.score)), skills, honesty: avg(hon), weak: ms[0].weak, feedback: ms[0].feedback, note: ms[0].note };
  });
}

async function recordMarks(env, job, data, marks) {
  const L = await lessonOf(env, job.lesson_id);
  const f = FORMATS[job.format], R = ROLES[job.track][job.role];
  const weight = f.weight * DIFFICULTY[job.difficulty].w;
  const byLetter = Object.fromEntries((Array.isArray(marks) ? marks : []).map(m => [letterOf(m?.candidate), m]));
  const sids = Object.keys(data.letters || {}).filter(sid => !sid.startsWith('__'));
  if (!sids.length) return;
  const students = Object.fromEntries((await env.DB.prepare(`SELECT id, name, notebook FROM camp_students WHERE id IN (${sids.map(() => '?').join(',')})`).bind(...sids).all()).results.map(s => [s.id, s]));
  const scores = [], stmts = [];
  const due = new Date(Date.now() + 6 * 86400e3).toISOString();
  const openRt = Object.fromEntries((await env.DB.prepare(`SELECT student_id, count(*) n FROM camp_retests WHERE done = 0 AND student_id IN (${sids.map(() => '?').join(',')}) GROUP BY student_id`).bind(...sids).all()).results.map(r => [r.student_id, r.n]));
  let best = null;
  for (const sid of sids) {
    const m = byLetter[data.letters[sid]], s = students[sid];
    if (!m || !s) continue;
    const score = Math.max(0, Math.min(100, Math.round(num(m.score))));
    const sk = {};
    const given = m.skills && typeof m.skills === 'object' ? m.skills : {};
    for (const [k] of R.skills) if (given[k] != null && given[k] !== '' && Number.isFinite(Number(given[k]))) sk[k] = Math.max(0, Math.min(100, Math.round(Number(given[k]))));
    if (m.honesty != null && Number.isFinite(Number(m.honesty))) sk._honesty = Math.max(0, Math.min(100, Math.round(Number(m.honesty))));
    scores.push({ student: sid, name: s.name, score, skills: sk });
    let notebook = `${s.notebook || ''}\n- ${cut(L.topic, 70)} (${job.difficulty} ${job.format}): ${cut(m.note, 220)}`.trim();
    if (notebook.length > 3500) notebook = await compact(env, notebook, 1800, `${s.name}'s notebook as a candidate ${R.title}`);
    stmts.push(env.DB.prepare(`INSERT INTO camp_results (at, lesson_id, student_id, score, feedback, answers_json, format, difficulty, weight, skills_json, setting) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(now(), job.lesson_id, sid, score, cut(m.feedback, 400), JSON.stringify(data.answers[sid]).slice(0, 12000), job.format, job.difficulty, weight, JSON.stringify(sk), L.setting || job.setting || 'home'));
    stmts.push(env.DB.prepare(`UPDATE camp_students SET lessons = lessons + 1, last_score = ?, notebook = ?, updated_at = ?,
      avg_score = (SELECT round(sum(score * weight) / sum(weight), 1) FROM (SELECT score, coalesce(weight, 1) weight FROM camp_results WHERE student_id = ? ORDER BY id DESC LIMIT 15)) WHERE id = ?`)
      .bind(score, notebook, now(), sid, sid));
    // Missed questions come back in a week, reworded (personal drills).
    for (const qn of (m.weak || []).map(Number).filter(n => n >= 1 && n <= (L.test || []).length).slice(0, Math.max(0, Math.min(2, 6 - (openRt[sid] || 0))))) {
      const q = L.test[qn - 1];
      stmts.push(env.DB.prepare(`INSERT INTO camp_retests (at, student_id, track, role, lesson_id, question, model_answer, skill, due_at, done) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`)
        .bind(now(), sid, job.track, job.role, job.lesson_id, cut(q.q, 1200), cut(q.model_answer, 1500), q.skill || null, due));
    }
    if (job.format !== 'drill' && score >= 75 && (!best || score > best.score)) best = { sid, score };
  }
  stmts.push(env.DB.prepare(`UPDATE camp_lessons SET scores_json = ?, cost_usd = ? WHERE id = ?`).bind(JSON.stringify(scores), data.cost || null, job.lesson_id));
  await env.DB.batch(stmts);
  // The best answer becomes a worked example for the whole class (last five kept).
  if (best) {
    const a = data.answers[best.sid] || {};
    const excerpt = job.format === 'roleplay' ? (a.transcript || []).filter(t => t.who === 'me').map(t => t.text).join(' / ')
      : (a.scenarios?.[0] || (a.answers || []).slice(0, 2).join(' / '));
    const line = `- ${cut(L.topic, 80)} (${f.label}, ${settingLabel(L.setting || job.setting)}) scored ${best.score}: ${cut(excerpt, 480)}`;
    const old = (await kvGet(env, examplesKey(job)) || '').split('\n').filter(x => x.startsWith('- '));
    await kvSet(env, examplesKey(job), [line, ...old].slice(0, 5).join('\n'));
  }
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
  await migrateToTeam(env); // once; anything that reads the class sees the one team
  const students = (await env.DB.prepare(`SELECT id, track, role, name, approach, status, lessons, avg_score, last_score, created_at FROM camp_students WHERE status != 'retired' ORDER BY track, role, id`).all()).results.filter(s => ROLES[s.track]?.[s.role]);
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
    const hon = sc.map(r => { try { const v = JSON.parse(r.skills_json || '{}')._honesty; return v == null ? null : { score: num(v), weight: r.weight }; } catch { return null; } }).filter(Boolean).slice(-15);
    const away = sc.filter(r => r.setting !== 'home');
    return { ...s, rating: rate(last), trend: last.length >= 5 && prev.length >= 5 ? Math.round((rate(last) - rate(prev)) * 10) / 10 : null, scored: sc.length,
      hard: sc.filter(r => r.difficulty === 'hard' || r.difficulty === 'expert').length, exams: sc.filter(r => ['exam', 'sim', 'simtest'].includes(r.format)).length, quizzes: sc.filter(r => r.format === 'quiz').length,
      skills, home_rating: rate(sc.filter(r => r.setting === 'home').slice(-15)), away_rating: rate(away.slice(-15)), away_scored: away.length,
      new_business: away.filter(r => r.setting === 'new').length, honesty: rate(hon) };
  });
}

// The bar for an interview with Reece (computed, not judged): 12+ marked tests in 30 days incl. 3+ hard or expert and 1+ long exam,
// weighted rating 85+, and 8+ points ahead of the rest of the role's class; plus, from 15 Dec, proof it travels: 4+ tests set outside
// their own business rated 80+, and no skill (with 3+ readings) below 70.
export function interviewReady(rows) {
  const out = [];
  for (const s of rows) {
    if (s.status !== 'active' || (s.scored || 0) < 8 || (s.hard || 0) < 3 || (s.exams || 0) < 1 || (s.rating ?? 0) < 85) continue;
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
${JSON.stringify(rows.map(x => ({ id: x.id, name: x.name, role: `${x.track}/${x.role}`, status: x.status, rating: x.rating, trend: x.trend, scored: x.scored, hard: x.hard, exams: x.exams, elsewhere: x.away_rating, honesty: x.honesty, skills: Object.fromEntries(Object.entries(x.skills || {}).filter(([, v]) => v.rating != null).map(([k, v]) => [k, Math.round(v.rating)])), approach: cut(x.approach, 60) })))}
Ready for interview (computed bar: 12+ tests incl. 3+ hard and an exam, rating 85+, 8+ ahead of their class, 4+ tests outside their own business rated 80+, no skill under 70): ${JSON.stringify(ready)}
Tests include quizzes, lessons, exams, real case studies (marked against what really happened), role-plays, personal drills and weekly team simulations. Papers are set in their own business, RBC-type clients, other UK businesses, or a new business they invent; "elsewhere" is their rating outside their own business. Point out standout skills (a candidate best in the camp at one skill is worth naming even if not ready).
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
  if (HA_ROLES.has(s.role)) {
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
  const live = !HA_ROLES.has(s.role) ? `The real one: Reece owns House Almanac (online personalised prints, no paying customer yet), a fractional FD practice with five SME clients, and is looking at buying owner-managed businesses and starting new ones, all run largely by AI agents. You join his team tomorrow as ${ROLES[s.track][s.role].title}. Where do you add the most value in your first 30 days, in which business, and how will he know it worked?`
    : HA_ROLES.has(s.role) ? `The real one: House Almanac has no paying customer yet after five weeks and has spent about a quarter of its £2,000. You take the job tomorrow. What do you do in your first week, and what would make you change course?` : `The real one: the founder has five clients and a full inbox; month end, VAT and payroll deadlines land in the same week as two new-client calls. What do you do first, and what do you hand back to him?`;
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
  await sendMail(env, { to: BRAND.from, bcc: false, fromName: 'Training camp', subject: `Training camp: interview ${s.name} for ${title}`,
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
  return HA_ROLES.has(s.role) ? `${s.name} is now the ${ROLES[s.track][s.role].title}, running at House Almanac from the next morning's run.` : `${s.name} is now on the team as ${ROLES[s.track][s.role].title}, ready for any of the businesses.`;
}

// What a live House Almanac role reads every day (company.js runRole).
export async function campBrief(env, role) {
  if (!ROLES.team[role]) return '';
  try {
    const live = JSON.parse(await kvGet(env, `camp_live_team_${role}`) || 'null');
    let notebook = '';
    if (live?.id && !live.id.endsWith('-0')) notebook = (await env.DB.prepare(`SELECT notebook FROM camp_students WHERE id = ?`).bind(live.id).first('notebook')) || '';
    const pb = await kvGet(env, `camp_playbook_team_${role}`) || '';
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

// ---------- seats: five trainees in every class, refilled after each weekly swap ----------
const SEATS = 5;
const CANDIDATES_TOOL = tool('submit_candidates', 'Hand in the new candidates.', {
  candidates: { type: 'array', items: { type: 'object', required: ['name', 'approach'], properties: { name: { type: 'string', description: 'A first name only, not used by anyone in the camp' }, approach: { type: 'string', description: 'Their way of doing the job, one sentence, max 200 characters' } } } },
}, ['candidates']);
export async function fillSeats(env, maxRoles = 6) {
  const all = (await env.DB.prepare(`SELECT id, track, role, name, approach, status, avg_score, retired_note FROM camp_students`).all()).results;
  const names = new Set(all.map(s => s.name.toLowerCase()));
  const added = [];
  for (const [track, rs] of Object.entries(ROLES)) for (const role of Object.keys(rs)) {
    if (added.length >= maxRoles) break;
    const mine = all.filter(s => s.track === track && s.role === role);
    const need = SEATS - mine.filter(s => ['active', 'interview'].includes(s.status)).length;
    if (need <= 0) continue;
    const R = ROLES[track][role];
    const leaders = mine.filter(s => s.status !== 'retired' && s.avg_score != null).sort((a, c) => c.avg_score - a.avg_score).slice(0, 2);
    const gone = mine.filter(s => s.status === 'retired').slice(-3);
    let r = null;
    try { r = await callTool(env, { model: MODELS.fast, maxTokens: 2000, tools: [CANDIDATES_TOOL],
      system: 'You design candidates for an agent training camp. Each candidate is an AI agent with a distinct, realistic way of doing the job (a philosophy a real professional might hold). Plain English.',
      messages: [{ role: 'user', content: `Role: ${R.title} (${TRACKS[track]}). ${ctxFor(track)}
Topics: ${R.topics.join('; ')}. Skills: ${R.skills.map(x => x[1]).join(', ')}.
Current class: ${JSON.stringify(mine.filter(s => s.status !== 'retired').map(s => ({ name: s.name, approach: s.approach, rating: s.avg_score })))}
${leaders.length ? `Doing best: ${leaders.map(s => `${s.name} (${s.avg_score}): ${s.approach}`).join(' | ')}` : ''}
${gone.length ? `Retired for being weakest: ${gone.map(s => `${s.approach} (${s.retired_note || ''})`).join(' | ')}` : ''}
Write ${need} new candidate${need > 1 ? 's' : ''}: each clearly different from everyone in the class${leaders.length ? ', borrowing what works for the leaders but with a twist of its own' : ''}, and avoiding what failed. Names must not be any of: ${[...names].slice(0, 300).join(', ')}.` }] }, 'submit_candidates'); }
    catch (e) { await logEvent(env, null, 'camp_error', { where: 'fillSeats', role, error: String(e).slice(0, 300) }); continue; }
    if (!r?.candidates?.length) { await logEvent(env, null, 'camp_error', { where: 'fillSeats', role, error: 'no candidates came back' }); continue; }
    let n = Math.max(0, ...mine.map(s => Number(String(s.id).split('-').pop()) || 0)) + 1;
    for (const c of (r?.candidates || []).slice(0, need)) {
      let name = cut(String(c.name || '').trim().split(/\s+/)[0], 20) || `Candidate${n}`;
      if (names.has(name.toLowerCase())) name = `${name} ${String.fromCharCode(65 + (n % 26))}.`;
      names.add(name.toLowerCase());
      const id = `${track}-${role}-${n++}`;
      await env.DB.prepare(`INSERT OR IGNORE INTO camp_students (id, track, role, name, approach, status, created_at, lessons, avg_score, notebook) VALUES (?, ?, ?, ?, ?, 'active', ?, 0, NULL, '')`).bind(id, track, role, name, cut(c.approach, 240), now()).run();
      added.push(`${name} (${track}/${role})`);
    }
  }
  return added;
}

// One-off (15 Dec): move every candidate, paper and note from the old House Almanac / RBC / Future tracks into the one team.
export async function migrateToTeam(env) {
  if ((await kvGet(env, 'camp_merged')) === '1') return false;
  const stmts = [];
  for (const [from, to] of Object.entries(ROLE_MAP)) {
    const [t, r] = from.split('/');
    for (const tbl of ['camp_students', 'camp_jobs', 'camp_lessons', 'camp_retests', 'camp_ratings']) stmts.push(env.DB.prepare(`UPDATE ${tbl} SET track = 'team', role = ? WHERE track = ? AND role = ?`).bind(to, t, r));
  }
  for (let i = 0; i < stmts.length; i += 50) await env.DB.batch(stmts.slice(i, i + 50));
  // Notes per role: playbooks, worked examples, Reece's ratings, the live hire.
  const rows = Object.fromEntries((await env.DB.prepare(`SELECT k, v FROM kv WHERE k LIKE 'camp_playbook_%' OR k LIKE 'camp_examples_%' OR k LIKE 'camp_taste_%' OR k LIKE 'camp_live_%'`).all()).results.map(r => [r.k, r.v]));
  const merged = {};
  for (const [from, to] of Object.entries(ROLE_MAP)) {
    const [t, r] = from.split('/');
    for (const kind of ['playbook', 'examples', 'taste']) { const v = rows[`camp_${kind}_${t}_${r}`]; if (v) (merged[`${kind}|${to}`] ||= []).push(v); }
    if (rows[`camp_live_${t}_${r}`] && t === 'ha') merged[`live|${to}`] = [rows[`camp_live_${t}_${r}`]];
  }
  for (const [key, parts] of Object.entries(merged)) {
    const [kind, role] = key.split('|');
    let v = parts.join('\n').trim();
    if (kind === 'playbook' && v.length > 7000) v = await compact(env, v, 4500, `the ${ROLES.team[role].title} playbook`);
    if (kind === 'examples') v = v.split('\n').filter(x => x.startsWith('- ')).slice(0, 5).join('\n');
    if (kind === 'taste') v = v.split('\n').filter(x => x.startsWith('- ')).slice(0, 4).join('\n');
    if (kind === 'live') v = parts[0];
    await kvSet(env, `camp_${kind}_team_${role}`, v);
  }
  await kvSet(env, 'camp_merged', '1');
  await logEvent(env, null, 'camp_merged', { roles: Object.keys(ROLES.team).length });
  return true;
}

// ---------- weekly swap (Reece, 15 Dec: "swap the weakest every week") ----------
// Monday: in each class, the lowest-rated trainee who has had a fair run (10+ days, 6+ marks in 30 days) is retired; fillSeats
// brings in a new candidate shaped by what works for the leaders. Live and interviewing candidates are never swapped.
export async function weeklySwap(env) {
  const rows = await league(env);
  const out = [];
  for (const [track, rs] of Object.entries(ROLES)) for (const role of Object.keys(rs)) {
    const cls = rows.filter(s => s.track === track && s.role === role);
    // Classes over five (the merged ones) are cut to their best five at once (Reece, 15 Dec: "shorten them all down to the 5 people each
    // role is allowed. so it gets rid of the worst performers straight away"). Candidates in an interview keep their seat.
    const trainees = cls.filter(s => s.status === 'active');
    const keep = SEATS - cls.filter(s => s.status === 'interview').length;
    if (trainees.length > keep) {
      const ranked = [...trainees].sort((a, c) => (c.rating ?? -1) - (a.rating ?? -1) || (c.scored || 0) - (a.scored || 0));
      for (const w of ranked.slice(Math.max(0, keep))) {
        const note = `cut to five: rating ${w.rating ?? 'none'} over ${w.scored || 0} tests`;
        await env.DB.prepare(`UPDATE camp_students SET status = 'retired', retired_at = ?, retired_note = ?, updated_at = ? WHERE id = ?`).bind(now(), note, now(), w.id).run();
        out.push({ at: now(), track, role, name: w.name, rating: w.rating, note });
      }
      continue;
    }
    const fair = cls.filter(s => s.status === 'active' && s.rating != null && (s.scored || 0) >= 6 && Date.parse(s.created_at || 0) < Date.now() - 10 * 86400e3);
    if (fair.length < 3) continue;
    const w = fair.sort((a, c) => a.rating - c.rating)[0];
    const sk = Object.entries(w.skills || {}).filter(([, v]) => v.rating != null).sort((a, c) => a[1].rating - c[1].rating)[0];
    const note = `rating ${w.rating} over ${w.scored} tests${sk ? `; weakest skill ${sk[0]} ${sk[1].rating}` : ''}`;
    await env.DB.prepare(`UPDATE camp_students SET status = 'retired', retired_at = ?, retired_note = ?, updated_at = ? WHERE id = ?`).bind(now(), note, now(), w.id).run();
    out.push({ at: now(), track, role, name: w.name, rating: w.rating, note });
  }
  const log = JSON.parse(await kvGet(env, 'camp_swaps') || '[]');
  await kvSet(env, 'camp_swaps', JSON.stringify([...out, ...log].slice(0, 60)));
  if (out.length) await logEvent(env, null, 'camp_swap', { retired: out.map(x => `${x.name} ${x.track}/${x.role}`) });
  return out;
}

// ---------- team simulations (weekly) ----------
// Four candidates from different roles run a business together for six simulated months; a game master plays the market.
const SIM_POOLS = { lead: [['team', 'md']], money: [['team', 'fd'], ['team', 'fpa']], sell: [['team', 'sales']], market: [['team', 'marketing'], ['team', 'content']] };
// 18 Dec (Reece: "give them longer. like let them go until failure ... maybe in 2 years or 12 months or 5 years they make it work. then
// they have learnt things so next time they can do it faster"): each turn is a quarter; a simulation runs until the business fails (cash
// runs out), hits its five-year ambition, or reaches 20 quarters. Older turns are folded into a running story so the cost per turn stays
// flat. At the end everyone gets a personal lesson in their notebook, and the team's lessons are passed to the next simulations.
const SIM_TURNS = 20, SIM_WEIGHT = 1.5;
const SIM_WAIT = { brief: 'briefing', decide: 'deciding', resolve: 'resolving', score: 'scoring' };
const turnName = (st, i) => (st.unit === 'quarter' ? `QUARTER ${i + 1} (year ${Math.floor(i / 4) + 1})` : `MONTH ${i + 1}`);
// 18 Dec: five simulations at a time, each with one trainee from every role (each class has five, so everyone is in one). When a
// simulation ends its people sit a personal test, then form a new team for a new business on the next tick.
export const SIM_TEAMS = 5;
const activeSimStages = `('brief', 'briefing', 'decide', 'deciding', 'resolve', 'resolving', 'score', 'scoring')`;
// 18 Dec: state was cut at 200,000 characters, which broke the JSON at about quarter 8 (20 people x full decisions per quarter) and
// failed every simulation. Older quarters now keep only a short version of each decision (players and the game master only ever see the
// last 3 in full; the story so far covers the rest), and the state is never cut mid-JSON.
function simCompact(st, short = 200) {
  const ms = st.months || [];
  for (let i = 0; i < ms.length - 3; i++) for (const d of Object.values(ms[i].decisions || {})) { if (d.decisions) d.decisions = cut(d.decisions, short); delete d.expect; }
  return st;
}
function simStateJson(st) {
  let t = JSON.stringify(simCompact(st));
  if (t.length > 900000) t = JSON.stringify(simCompact(st, 60));
  return t;
}
// One-off repair (18 Dec): sims 4-8 (the first round) broke at quarter 8. Keep the complete quarters and score them as stopped early, so
// everyone still gets their marks, lessons and post-simulation test. Sims 9-18 were duplicate starts (people in two teams at once): void.
export async function simRepair(env) {
  if (await kvGet(env, 'camp_sim_repair_1')) return;
  await kvSet(env, 'camp_sim_repair_1', now());
  const rows = (await env.DB.prepare(`SELECT id, state_json FROM camp_sims WHERE stage = 'failed' AND id BETWEEN 4 AND 18`).all().catch(() => ({ results: [] }))).results;
  const stmts = [];
  for (const r of rows) {
    if (r.id > 8) { stmts.push(env.DB.prepare(`UPDATE camp_sims SET stage = 'void', error = 'started twice at once; lost to a storage fault at quarter 8' WHERE id = ?`).bind(r.id)); continue; }
    const t = r.state_json || '';
    let st = null;
    try { st = JSON.parse(t); } catch {
      const k = t.lastIndexOf('},{"decisions":{');
      if (k > 0) try { st = JSON.parse(t.slice(0, k + 1) + ']}'); } catch { st = null; }
    }
    if (!st?.months?.length) { stmts.push(env.DB.prepare(`UPDATE camp_sims SET stage = 'void', error = 'state lost' WHERE id = ?`).bind(r.id)); continue; }
    st.unit = 'quarter'; st.outcome = 'stopped'; delete st.pending;
    stmts.push(env.DB.prepare(`UPDATE camp_sims SET stage = 'score', month = ?, tries = 0, batch_id = NULL, error = NULL, state_json = ? WHERE id = ?`).bind(st.months.length, simStateJson(st), r.id));
  }
  if (stmts.length) await env.DB.batch(stmts);
  await logEvent(env, null, 'camp_sim_repair', { rows: rows.length });
}
export async function ensureSims(env) {
  const active = (await env.DB.prepare(`SELECT team_json FROM camp_sims WHERE stage IN ${activeSimStages}`).all()).results;
  if (active.length >= SIM_TEAMS) return [];
  const busy = new Set(active.flatMap(x => JSON.parse(x.team_json || '[]').map(m => m.id)));
  // Waiting for their post-simulation test? Leave them out until it is marked.
  const testing = new Set((await env.DB.prepare(`SELECT area FROM camp_jobs WHERE format = 'simtest' AND stage NOT IN ('done', 'failed')`).all()).results.map(r => r.area));
  const pool = (await env.DB.prepare(`SELECT id, track, role, name, approach FROM camp_students WHERE status IN ('active', 'interview') AND track = 'team'`).all()).results
    .filter(s => ROLES.team[s.role] && !busy.has(s.id) && !testing.has(s.id)).sort(() => Math.random() - 0.5);
  const byRole = {};
  for (const s of pool) (byRole[s.role] ||= []).push(s);
  const n0 = num(await env.DB.prepare(`SELECT count(*) n FROM camp_sims`).first('n'));
  const made = [];
  for (let t = active.length; t < SIM_TEAMS; t++) {
    const team = Object.keys(ROLES.team).map(r => byRole[r]?.shift()).filter(Boolean)
      .map(s => ({ id: s.id, name: s.name, track: s.track, role: s.role, title: ROLES.team[s.role].title, approach: s.approach }));
    if (team.length < 10) break; // wait until most roles are free
    const k = (n0 + t) % 4;
    const setting = k === 0 ? 'new' : k === 1 ? `client:${(n0 + t) % CLIENTS.length}` : k === 2 ? `other:${(n0 + t) % OTHERS.length}` : 'home';
    await env.DB.prepare(`INSERT INTO camp_sims (created_at, updated_at, setting, team_json, state_json, month, stage, tries) VALUES (?, ?, ?, ?, '{"months":[],"unit":"quarter"}', 0, 'brief', 0)`).bind(now(), now(), setting, JSON.stringify(team)).run();
    made.push(`${team.length} people`);
  }
  if (made.length) await logEvent(env, null, 'camp_sims_started', { sims: made });
  return made;
}
export async function startSims(env) { return ensureSims(env); }
async function simReady(env) {
  return (await env.DB.prepare(`SELECT * FROM camp_sims WHERE stage IN ('brief', 'decide', 'resolve', 'score') ORDER BY id LIMIT 10`).all().catch(() => ({ results: [] }))).results;
}
const simHistory = (st, team, forId = null) => {
  const ms = st.months || [], keep = st.unit === 'quarter' ? 3 : ms.length, from = Math.max(0, ms.length - keep);
  return (from > 0 && st.so_far ? `THE STORY SO FAR (turns 1-${from}): ${st.so_far}\n\n` : '') + ms.slice(from).map((m, j) => simTurn(st, team, m, from + j, forId, from + j === ms.length - 1)).join('\n\n');
};
// Big teams: a member sees their own decisions in full and the rest of the team's latest moves in short; the game master sees results only.
const simTurn = (st, team, m, i, forId = null, latest = true) => {
  const big = team.length > 6;
  const who = team.filter(p => !big || p.id === forId || (latest && forId !== 'gm'));
  return `${turnName(st, i)}\n${who.map(p => `${p.title} (${p.name}): ${cut(m.decisions?.[p.id]?.decisions || '(no decision)', big && p.id !== forId ? 220 : 700)}${m.decisions?.[p.id]?.spend_gbp != null ? ` [spend £${m.decisions[p.id].spend_gbp}]` : ''}`).join('\n')}\nRESULT: ${cut(m.result?.story, 700)} Revenue £${m.result?.revenue_gbp ?? '?'}, costs £${m.result?.costs_gbp ?? '?'}, cash £${m.result?.cash_gbp ?? '?'}, customers ${m.result?.customers ?? '?'}.`;
};
async function simRequests(env, sim) {
  const team = JSON.parse(sim.team_json || '[]'), st = JSON.parse(sim.state_json || '{}');
  const world = st.world ? `THE BUSINESS: ${st.world.business}\nMARKET: ${st.world.market}\nSTARTING CASH: £${st.world.cash_gbp}\nGOAL: ${st.world.goal}` : '';
  const q = st.unit === 'quarter';
  const lessons = q ? (await kvGet(env, 'camp_sim_lessons') || '') : '';
  const unit = q ? 'quarter' : 'month';
  // 16 Dec recalibration: the first three sims were played "harshly" against stretch goals the game master set itself, so teams that
  // kept the business alive with sensible moves scored 27-30. The market is now realistic (neither generous nor punishing), the goal is
  // one a strong team could hit, and the score compares the team with what a competent and an excellent team would achieve here.
  const gm = `You are the game master of a business simulation at an agent training camp. Play the market realistically: real UK numbers, believable lags (customers and buyers take time), real costs, and the occasional shock, neither generous nor punishing. Decisions should matter: good, joined-up decisions should visibly beat vague, uncoordinated or reckless ones. Never mention AI or training to the players.`;
  if (sim.stage === 'brief') return [{ custom_id: `s${sim.id}-g`, params: { model: MODELS.research, max_tokens: 4000, system: gm,
    tools: [tool('submit_world', 'Set up the business.', { business: { type: 'string', description: 'What it sells, to whom, at what price, through which channels; max 600 characters' }, market: { type: 'string', description: 'Market facts, competitors, seasonality, costs; max 600 characters' }, cash_gbp: { type: 'number' }, goal: { type: 'string', description: q ? 'The ambition to reach within five years (a revenue level reached profitably, or another clear business outcome): achievable for a strong team that learns from its mistakes, max 200 characters' : 'What success looks like after six months: a goal a strong team could realistically hit with good decisions (a stretch, not a fantasy), max 200 characters' } }, ['business', 'market', 'cash_gbp', 'goal'])],
    messages: [{ role: 'user', content: `Set up the business for this team. Setting: ${settingText(sim.setting, 'team')}. Starting cash £15,000-£50,000. Team: ${team.map(p => p.title).join(', ')}.${team.length > 6 ? ' The whole team plays: make the business big and real enough that every one of these roles has real decisions to make (contracts, people, data, products, suppliers, customers, money).' : ''}${sim.setting === 'new' ? ' Pick a realistic new UK business Reece could start, run by AI agents.' : ''} Hand in with submit_world.` }] } }];
  if (sim.stage === 'decide') return team.map(p => ({ custom_id: `s${sim.id}-d-${p.id}`.slice(0, 64), params: { model: MODELS.research, max_tokens: 2500, output_config: { effort: 'low' },
    system: [{ type: 'text', text: `Business simulation at an agent training camp. You are ${p.name}, the ${p.title}, in a team of ${team.length}: ${team.map(x => `${x.name} (${x.title})`).join(', ')}. Your approach: ${p.approach}\n${world}${q ? `\nThe simulation runs until the business reaches its goal, runs out of cash, or five years pass. Mistakes are allowed: notice them, change course and learn.${lessons ? `\nLessons from earlier simulations:\n${lessons}` : ''}` : ''}`, cache_control: CC }],
    tools: [tool('submit_decision', `Your decisions for this ${unit}.`, { decisions: { type: 'string', description: `What you do this ${unit} in your role, specific, max 150 words` }, spend_gbp: { type: 'number', description: `What your decisions cost this ${unit}` }, expect: { type: 'string', description: 'What you expect to happen, max 60 words' } }, ['decisions', 'spend_gbp', 'expect'])],
    messages: [{ role: 'user', content: `${simHistory(st, team, p.id) || `This is ${unit} 1.`}\n\n${q ? `Quarter ${sim.month + 1} (year ${Math.floor(sim.month / 4) + 1}) of up to ${SIM_TURNS}` : `Month ${sim.month + 1} of 6`}: decide for your area, building on what the team did. Hand in with submit_decision.` }] } }));
  if (sim.stage === 'resolve') return [{ custom_id: `s${sim.id}-g`, params: { model: MODELS.research, max_tokens: 6000, system: `${gm}\n${world}`,
    tools: [tool('submit_month', `Resolve the ${unit}.`, { story: { type: 'string', description: 'What happened and why, max 150 words' }, revenue_gbp: { type: 'number', description: `Revenue in the ${unit}` }, costs_gbp: { type: 'number', description: `Costs in the ${unit}` }, cash_gbp: { type: 'number', description: 'Cash at the end' }, customers: { type: 'number' },
      ...(q ? { status: { type: 'string', enum: ['going', 'failed', 'goal_reached'], description: 'failed = cash has run out and no one will fund it; goal_reached = the goal is met' }, so_far: { type: 'string', description: 'The whole journey so far in max 120 words: what worked, the mistakes and how they recovered' } } : {}) }, ['story', 'revenue_gbp', 'costs_gbp', 'cash_gbp', 'customers', ...(q ? ['status', 'so_far'] : [])])],
    messages: [{ role: 'user', content: `${simHistory(st, team, 'gm')}\n\nTHIS ${unit.toUpperCase()} (${sim.month + 1}), the team's decisions:\n${team.map(p => `${p.title} (${p.name}): ${cut(st.pending?.[p.id]?.decisions || '(no decision)', team.length > 6 ? 600 : 900)} [spend £${st.pending?.[p.id]?.spend_gbp ?? 0}; expects: ${cut(st.pending?.[p.id]?.expect, 200)}]`).join('\n')}\nResolve the ${unit} with submit_month.` }] } }];
  if (sim.stage === 'score') return [{ custom_id: `s${sim.id}-g`, params: { model: MODELS.research, max_tokens: 12000, system: `${gm}\n${world}`,
    tools: [tool('submit_scores', 'Score the team.', { summary: { type: 'string', description: q ? 'How it went, numbers first: how far they got and how long it took, the big mistakes and recoveries, max 400 characters' : 'How the six months went, numbers first, max 300 characters' },
      ...(q ? { lessons: { type: 'array', maxItems: 3, items: { type: 'string' }, description: 'Up to 3 lessons any future team should take from this run, max 200 characters each' },
        industry: { type: 'array', maxItems: 4, items: { type: 'string' }, description: 'Up to 4 short, well-documented real examples of businesses in the same or a similar industry and what happened to them (name the company; only cases you are sure of), max 300 characters each' } } : {}), team_score: { type: 'number', description: '0-100: the business result compared with what teams could realistically achieve from this start in this market. 50 = what an average competent team would do; 70 = good; 85+ = excellent; under 30 = clearly worse than doing the obvious things well' }, members: { type: 'array', items: { type: 'object', required: ['id', 'score', 'feedback'], properties: { id: { type: 'string' }, score: { type: 'number', description: '0-100 on the same scale: the quality of their decisions and judgement in their role, and how well they worked with the team, not luck' }, feedback: { type: 'string', description: 'Max 40 words' }, ...(q ? { lesson: { type: 'string', description: 'What this person must do differently next time, max 30 words' } } : {}) } } } }, ['summary', 'team_score', 'members'])],
    messages: [{ role: 'user', content: `${simHistory(st, team, 'gm')}\n\n${q ? `The run is over after ${sim.month} quarters (${st.outcome === 'failed' ? 'the business failed' : st.outcome === 'goal_reached' ? 'the goal was reached' : st.outcome === 'stopped' ? 'the run was stopped early by a technical fault, not by the team: judge the quarters played' : 'five years passed'}). Reaching the goal faster scores higher; failing scores low unless they were unlucky and handled it well; recovering from mistakes counts in their favour.` : 'The six months are over.'} Score the team and each member (ids: ${team.map(p => `${p.id} = ${p.title}`).join(', ')}). Judge against what was realistically possible from this start in this market, not only against the goal: say in the summary what a strong team would have done differently. Credit good judgement and teamwork, not luck. Hand in with submit_scores.` }] } }];
  return [];
}
export async function ingestSims(env, batchId, url) {
  const sims = (await env.DB.prepare(`SELECT * FROM camp_sims WHERE batch_id = ?`).bind(batchId).all().catch(() => ({ results: [] }))).results;
  if (!sims.length) return 0;
  const results = await batchResults(env, url);
  let usd = 0, moved = 0;
  for (const sim of sims) {
    const mine = results.filter(r => String(r.custom_id || '').startsWith(`s${sim.id}-`));
    const msgs = mine.map(r => ({ id: r.custom_id, msg: r.result?.type === 'succeeded' ? r.result.message : null }));
    for (const m of msgs) if (m.msg) usd += usdOf(m.msg.model, m.msg.usage, 0.5);
    const team = JSON.parse(sim.team_json || '[]'), st = JSON.parse(sim.state_json || '{}');
    const gmOut = (name) => toolInput(msgs.find(m => m.id === `s${sim.id}-g`)?.msg, name);
    let stage = sim.stage, month = sim.month, tries = sim.tries, result = null;
    const retry = () => { tries++; stage = tries > 3 ? 'failed' : { briefing: 'brief', deciding: 'decide', resolving: 'resolve', scoring: 'score' }[sim.stage]; };
    if (sim.stage === 'briefing') { const w = gmOut('submit_world'); if (w?.business) { st.world = { business: cut(w.business, 700), market: cut(w.market, 700), cash_gbp: num(w.cash_gbp) || 25000, goal: cut(w.goal, 240) }; stage = 'decide'; } else retry(); }
    else if (sim.stage === 'deciding') {
      st.pending = {};
      for (const p of team) { const d = toolInput(msgs.find(m => m.id === `s${sim.id}-d-${p.id}`.slice(0, 64))?.msg, 'submit_decision'); if (d?.decisions) st.pending[p.id] = { decisions: cut(d.decisions, 1200), spend_gbp: num(d.spend_gbp), expect: cut(d.expect, 300) }; }
      if (Object.keys(st.pending).length) stage = 'resolve'; else retry();
    } else if (sim.stage === 'resolving') {
      const r = gmOut('submit_month');
      if (r?.story) {
        (st.months ||= []).push({ decisions: st.pending || {}, result: { story: cut(r.story, 900), revenue_gbp: num(r.revenue_gbp), costs_gbp: num(r.costs_gbp), cash_gbp: num(r.cash_gbp), customers: num(r.customers), status: r.status || null } });
        delete st.pending; month++;
        if (st.unit === 'quarter') {
          if (r.so_far) st.so_far = cut(r.so_far, 900);
          const out = r.status === 'goal_reached' ? 'goal_reached' : (r.status === 'failed' || num(r.cash_gbp) < 0) ? 'failed' : null;
          if (out) st.outcome = out; else if (month >= SIM_TURNS) st.outcome = 'time_up';
          stage = st.outcome ? 'score' : 'decide';
        } else stage = month >= 6 ? 'score' : 'decide';
      }
      else retry();
    } else if (sim.stage === 'scoring') {
      const r = gmOut('submit_scores');
      if (r?.members?.length) {
        result = { summary: cut(r.summary, 500), team_score: Math.round(num(r.team_score)), outcome: st.outcome || null, turns: month, unit: st.unit || 'month',
          lessons: (Array.isArray(r.lessons) ? r.lessons : []).slice(0, 3).map(x => cut(x, 220)), industry: (Array.isArray(r.industry) ? r.industry : []).slice(0, 4).map(x => cut(x, 320)),
          members: team.map(p => { const m = r.members.find(x => x.id === p.id) || {}; return { id: p.id, name: p.name, title: p.title, score: Math.max(0, Math.min(100, Math.round(num(m.score)))), feedback: cut(m.feedback, 300), lesson: cut(m.lesson, 200) }; }), last: st.months?.slice(-1)[0]?.result || null };
        if (result.lessons.length) {
          const old = (await kvGet(env, 'camp_sim_lessons') || '').split('\n').filter(x => x.startsWith('- '));
          await kvSet(env, 'camp_sim_lessons', [...result.lessons.map(x => `- ${x}`), ...old].slice(0, 12).join('\n'));
        }
        const stmts = [];
        for (const m of result.members) {
          const score = Math.round((m.score + result.team_score) / 2);
          stmts.push(env.DB.prepare(`INSERT INTO camp_results (at, lesson_id, student_id, score, feedback, answers_json, format, difficulty, weight, skills_json, setting) VALUES (?, NULL, ?, ?, ?, ?, 'sim', 'hard', ?, '{}', ?)`)
            .bind(now(), m.id, score, m.feedback, JSON.stringify({ sim: sim.id }), SIM_WEIGHT, sim.setting));
          stmts.push(env.DB.prepare(`UPDATE camp_students SET lessons = lessons + 1, last_score = ?, notebook = coalesce(notebook, '') || ?, updated_at = ?,
            avg_score = (SELECT round(sum(score * weight) / sum(weight), 1) FROM (SELECT score, coalesce(weight, 1) weight FROM camp_results WHERE student_id = ? ORDER BY id DESC LIMIT 15)) WHERE id = ?`)
            .bind(score, `\n- Team simulation (${settingLabel(sim.setting)}${result.outcome ? `, ${result.outcome.replace('_', ' ')} after ${result.turns} ${result.unit}s` : ''}), team ${result.team_score}/100: ${cut(m.lesson || m.feedback, 200)}`, now(), m.id, m.id));
        }
        // A personal test for everyone, on what they did here and on similar real businesses (18 Dec).
        if (st.unit === 'quarter') for (const m of result.members) {
          const mem = team.find(p => p.id === m.id);
          if (mem) stmts.push(env.DB.prepare(`INSERT INTO camp_jobs (created_at, updated_at, track, role, format, difficulty, kind, area, stage, tries, data_json, setting) VALUES (?, ?, ?, ?, 'simtest', 'hard', ?, ?, 'teach', 0, '{}', ?)`)
            .bind(now(), now(), mem.track || 'team', mem.role, String(sim.id), m.id, sim.setting));
        }
        await env.DB.batch(stmts);
        stage = 'done';
      } else retry();
    }
    await env.DB.prepare(`UPDATE camp_sims SET stage = ?, month = ?, tries = ?, batch_id = NULL, state_json = ?, result_json = coalesce(?, result_json), updated_at = ? WHERE id = ?`)
      .bind(stage, month, tries, simStateJson(st), result ? JSON.stringify(result) : null, now(), sim.id).run();
    moved++;
  }
  await addCampUsd(env, usd);
  return moved;
}

// ---------- Reece's taste: he rates an anonymous answer; the markers see his last few verdicts ----------
const BAND = (s) => (s >= 75 ? 'good' : s >= 55 ? 'ok' : 'bad');
export async function nextToRate(env) {
  const r = await env.DB.prepare(`SELECT r.id, r.score, r.answers_json, l.topic, l.format, l.track, l.role, l.setting, l.lesson, l.test_json, l.scenarios_json, l.scenario FROM camp_results r JOIN camp_lessons l ON l.id = r.lesson_id
    WHERE r.at >= ? AND l.format IN ('lesson', 'exam', 'case', 'roleplay') AND r.id NOT IN (SELECT result_id FROM camp_ratings) ORDER BY random() LIMIT 1`).bind(new Date(Date.now() - 10 * 86400e3).toISOString()).first();
  if (!r || !ROLES[r.track]?.[r.role]) return null;
  const a = JSON.parse(r.answers_json || '{}');
  const L = parseLesson(r);
  const st = await ratingStats(env);
  return { result_id: r.id, role: ROLES[r.track][r.role].title, business: TRACKS[r.track], format: FORMATS[r.format]?.label || r.format, setting: settingText(r.setting, r.track), topic: r.topic,
    situation: r.format === 'roleplay' ? r.lesson : null, transcript: a.transcript || null,
    // Full questions and answers: Reece is judging the whole answer (15 Dec: a 500-character cut made them look unfinished).
    questions: r.format === 'roleplay' ? [] : (L.test || []).map(q => q.q), answers: a.answers || [], scenarios: (L.scenarios || []).map(s => s.situation), plans: a.scenarios || [], stats: st };
}
async function ratingStats(env) {
  const rows = (await env.DB.prepare(`SELECT verdict, marker_score FROM camp_ratings`).all().catch(() => ({ results: [] }))).results;
  const agree = rows.filter(x => BAND(x.marker_score) === x.verdict).length;
  return { rated: rows.length, agree_pct: rows.length ? Math.round(agree / rows.length * 100) : null };
}
export async function rateAnswer(env, id, verdict, note = '') {
  if (!['good', 'ok', 'bad'].includes(verdict)) return { error: 'Pick good, ok or bad.' };
  const r = await env.DB.prepare(`SELECT r.id, r.score, r.student_id, r.answers_json, l.track, l.role, l.topic FROM camp_results r JOIN camp_lessons l ON l.id = r.lesson_id WHERE r.id = ?`).bind(id).first();
  if (!r) return { error: 'Not found.' };
  if (await env.DB.prepare(`SELECT id FROM camp_ratings WHERE result_id = ?`).bind(id).first()) return { error: 'Already rated.' };
  await env.DB.prepare(`INSERT INTO camp_ratings (at, result_id, student_id, track, role, verdict, marker_score, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).bind(now(), id, r.student_id, r.track, r.role, verdict, r.score, cut(note, 500)).run();
  const a = JSON.parse(r.answers_json || '{}');
  const excerpt = a.transcript ? a.transcript.filter(t => t.who === 'me').map(t => t.text).join(' / ') : (a.scenarios?.[0] || (a.answers || []).join(' / '));
  const line = `- Reece rated "${verdict}" an answer the markers gave ${r.score} (${cut(r.topic, 60)})${note ? `; his note: ${cut(note, 200)}` : ''}. Answer: ${cut(excerpt, 300)}`;
  const k = `camp_taste_${r.track}_${r.role}`;
  const old = (await kvGet(env, k) || '').split('\n').filter(x => x.startsWith('- '));
  await kvSet(env, k, [line, ...old].slice(0, 4).join('\n'));
  return { marker_score: r.score, agree: BAND(r.score) === verdict, stats: await ratingStats(env) };
}

// ---------- schedule (cron every 30 min) ----------
export async function campCron(env, d, startAgent) {
  try {
    const jobs = [];
    const slot = d.toISOString().slice(0, 16).replace(/[-:T]/g, '');
    if ((await kvGet(env, 'camp_paused')) !== 'true') { jobs.push(startAgent(env, 'camp_tick', slot)); jobs.push(startAgent(env, 'sim_run', slot)); }
    const today = d.toISOString().slice(0, 10);
    if (d.getUTCHours() >= 20 && (await kvGet(env, 'camp_review_day')) !== today) {
      await kvSet(env, 'camp_review_day', today);
      jobs.push(startAgent(env, 'camp_review', today));
    }
    // Mondays: retire the weakest trainee in each class (new candidates join on the next ticks). Wednesdays: start the team simulations.
    const wk = new Date(d.getTime() - ((d.getUTCDay() + 6) % 7) * 86400e3).toISOString().slice(0, 10);
    if (d.getUTCDay() === 1 && d.getUTCHours() >= 6 && (await kvGet(env, 'camp_swap_week')) !== wk) { await kvSet(env, 'camp_swap_week', wk); await weeklySwap(env); }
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
  const sims = (await env.DB.prepare(`SELECT id, created_at, setting, stage, month, team_json, result_json FROM camp_sims ORDER BY id DESC LIMIT 6`).all().catch(() => ({ results: [] }))).results
    .map(x => ({ id: x.id, at: x.created_at, where: settingLabel(x.setting), stage: x.stage, month: x.month, team: JSON.parse(x.team_json || '[]').map(m => `${m.name} (${m.title})`), result: JSON.parse(x.result_json || 'null') }));
  const extra = { marker: JSON.parse(await kvGet(env, 'camp_marker_stats') || '{}'), ratings: await ratingStats(env), swaps: JSON.parse(await kvGet(env, 'camp_swaps') || '[]').slice(0, 30), sims,
    titles: Object.fromEntries(Object.entries(ROLES).flatMap(([t, rs]) => Object.entries(rs).map(([r, R]) => [`${t}/${r}`, R.title]))), tracks: TRACKS, areas: AREAS, ha_roles: [...HA_ROLES],
    retests_open: num(await env.DB.prepare(`SELECT count(*) n FROM camp_retests WHERE done = 0`).first('n').catch(() => 0)) };
  return { ...extra, marks_total: count, papers_24h: Object.fromEntries(day1.map(r => [r.format || 'lesson', r.n])), jobs, last_tick: await kvGet(env, 'camp_tick_at'), budget: await campBudget(env), top,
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
  if (!ROLES[track]?.[role]) { role = ROLE_MAP[`${track}/${role}`] || role; track = 'team'; }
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
.num{text-align:right;white-space:nowrap}th.num{white-space:normal;min-width:88px;max-width:120px;line-height:1.25;font-size:12px;letter-spacing:0;text-transform:none}td.cand{min-width:220px}.best{background:rgba(74,122,79,.18);font-weight:700}.small{font-size:12px;margin-top:2px;max-width:320px}sup{color:var(--muted)}`;
const KEY_JS = `var STORE='ha_dash_key',key=null,m=location.hash.match(/k=([a-f0-9]{32})/);
if(m){key=m[1];try{localStorage.setItem(STORE,key)}catch(e){}history.replaceState(null,'',location.pathname)}else{try{key=localStorage.getItem(STORE)}catch(e){}}
function e(s){return String(s==null?'':s).replace(/[&<>"]/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]})}
function api(p,body){return fetch(p,{method:body?'POST':'GET',headers:{'x-dash-key':key||'','content-type':'application/json'},body:body?JSON.stringify(body):undefined}).then(function(r){if(r.status===403){document.getElementById('app').style.display='none';document.getElementById('locked').style.display='block';return null}return r.json()})}`;
const shell = (title, body, script) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><meta name="robots" content="noindex"><style>${PAGE_CSS}</style></head><body><main>
<div id="locked"><h1>${title}</h1><p class="sub">Open this page from your dashboard or camp link once, then it works here.</p></div><div id="app">${body}</div>
<script>${KEY_JS}\n${script}</script></main></body></html>`;

export function campPageHtml() {
  return shell('Training camp', `<h1>Training camp</h1><div class="sub" id="meta">Loading…</div><div class="cards" id="cards"></div>
<div id="rate"></div><div id="ivs"></div><div id="review"></div><div id="checks"></div><div id="week"></div><div id="tables"></div><h2>Recent papers</h2><div id="lessons"></div><h2>Playbooks</h2><div id="pbs"></div>`, `
var D=null,NAMES={team:'Team',ha:'House Almanac',rbc:'RBC OS',future:'Future team'};
function cell(v,n,best){if(v==null)return '<td class="num sub">–</td>';return '<td class="num'+(best?' best':'')+'" title="'+(n==null?'':e(n)+' readings')+'">'+e(Math.round(v))+(n!=null&&n<3?'<sup>*</sup>':'')+'</td>'}
function table(k,g){var sk=(D.skills||{})[k]||[];var best={};
sk.forEach(function(x){var vals=g.map(function(s){var v=s.skills&&s.skills[x[0]];return v&&v.rating}).filter(function(v){return v!=null});var top=vals.length?Math.max.apply(null,vals):null;best[x[0]]=vals.length>1&&vals.some(function(v){return v!==top})?top:null});
function topOf(f){var v=g.map(f).filter(function(x){return x!=null});return v.length>1?Math.max.apply(null,v):null}
var bO=topOf(function(s){return s.rating}),bA=topOf(function(s){return s.away_rating}),bH=topOf(function(s){return s.honesty});
return '<div class="wrap"><table><tr><th>Candidate</th><th class="num">Overall</th>'+sk.map(function(x){return '<th class="num">'+e(x[1])+'</th>'}).join('')+'<th class="num">Elsewhere</th><th class="num">Honesty</th><th class="num">Trend</th><th class="num">Tests</th></tr>'+
g.sort(function(a,b){return (b.rating||0)-(a.rating||0)}).map(function(s){return '<tr><td class="cand"><b>'+e(s.name)+'</b> '+(s.status==='live'?'<span class="tag live">'+(String(s.id).slice(-2)==='-0'?'live now':'hired')+'</span>':s.status==='interview'?'<span class="tag interview">interview</span>':'')+'<div class="sub small">'+e(s.approach)+'</div></td>'+cell(s.rating,s.scored,s.rating!=null&&s.rating===bO)+
sk.map(function(x){var v=s.skills&&s.skills[x[0]];return cell(v&&v.rating,v&&v.n,v&&v.rating!=null&&v.rating===best[x[0]])}).join('')+cell(s.away_rating,s.away_scored,s.away_rating!=null&&s.away_rating===bA)+cell(s.honesty,null,s.honesty!=null&&s.honesty===bH)+
'<td class="num">'+(s.trend==null?'–':(s.trend>0?'+':'')+e(s.trend))+'</td><td class="num" title="hard or expert, exams">'+e(s.scored)+' <span class="sub">('+e(s.hard)+', '+e(s.exams)+')</span></td></tr>'}).join('')+'</table></div>'}
function rateCard(){api('/camp/rate').then(function(r){var el=document.getElementById('rate');if(!r||r.none){el.innerHTML='';return}
var st=r.stats||{};var body=r.transcript?'<p class="sub">'+e(r.situation)+'</p>'+r.transcript.map(function(t){return '<div class="msg '+(t.who==='me'?'me':'them')+'">'+e(t.text)+'</div>'}).join(''):
r.questions.map(function(q,i){return '<p><b>'+(i+1)+'. '+e(q)+'</b><br>'+e(r.answers[i]||'')+'</p>'}).join('')+r.scenarios.map(function(q,i){return '<p><b>Scenario: </b>'+e(q)+'</p><p>'+e(r.plans[i]||'')+'</p>'}).join('');
el.innerHTML='<h2>Rate an answer</h2><p class="sub">Helps the markers judge like you. Anonymous candidate. '+(st.rated?'You have rated '+st.rated+'; markers agreed with you '+st.agree_pct+'% of the time.':'')+'</p><details class="rate"><summary>'+e(r.role)+' · '+e(r.format)+' · '+e(r.topic)+'</summary><p class="sub">Set in '+e(r.setting)+'</p><div class="chat">'+body+'</div><textarea id="rnote" placeholder="Optional: why"></textarea><div class="row"><button class="hire" data-v="good">Good</button><button data-v="ok">OK</button><button class="no" data-v="bad">Bad</button></div><p class="sub" id="rres"></p></details>';
el.querySelectorAll('button[data-v]').forEach(function(b){b.onclick=function(){api('/camp/rate',{result_id:r.result_id,verdict:b.getAttribute('data-v'),note:document.getElementById('rnote').value}).then(function(x){document.getElementById('rres').textContent=x&&x.error?x.error:'Markers gave it '+x.marker_score+'/100 ('+(x.agree?'agrees with you':'disagrees: they will see your verdict')+'). Loading another…';setTimeout(rateCard,1800)})}})})}
api('/camp/data').then(function(d){if(!d)return;D=d;var b=d.budget,p=d.papers_24h||{};
document.getElementById('meta').textContent=d.marks_total+' answers marked · this month $'+b.camp_month_usd+' of $'+b.allowance_usd+(b.paused?' · PAUSED':'')+' · last run '+(d.last_tick||'').slice(11,16)+' UTC';
var tot=Object.keys(p).reduce(function(t,k){return t+p[k]},0);
document.getElementById('cards').innerHTML=[['Papers in 24h',tot,Object.keys(p).map(function(k){return p[k]+' '+k}).join(', ')],['In progress',Object.keys(d.jobs).filter(function(k){return k!=='done'&&k!=='failed'}).reduce(function(t,k){return t+d.jobs[k]},0),'tests being written, sat or marked'],['Candidates',d.students.length,Object.keys(d.titles).length+' roles · '+e(d.retests_open)+' re-tests queued'],['Today','$'+b.camp_today_usd,'of $'+b.today_budget_usd],['This month','$'+b.camp_month_usd,'of $'+b.allowance_usd+' room']].map(function(c){return '<div class="card"><span>'+c[0]+'</span><b>'+e(c[1])+'</b><span>'+e(c[2])+'</span></div>'}).join('');
document.getElementById('ivs').innerHTML=(d.interviews||[]).length?'<h2>Interviews</h2>'+d.interviews.map(function(i){return '<div class="box"><b>'+e(i.name)+'</b> · '+e(d.titles[i.role]||i.role)+' · '+e(i.status.replace('_',' '))+' · <a href="/camp/interview/'+i.id+'">open</a></div>'}).join(''):'';
var rv=d.review;document.getElementById('review').innerHTML=rv?'<h2>Class reviewer</h2><p>'+e(rv.summary)+'</p>':'';
var m=d.marker||{};document.getElementById('checks').innerHTML='<h2>Marking checks</h2><p class="sub">'+(m.double?e(m.double)+' papers double-marked · markers more than 15 points apart on '+Math.round((m.disagree||0)/m.double*100)+'% (a senior examiner settles those) · planted answers caught '+(m.plant_checks?Math.round((1-(m.plant_fails||0)/m.plant_checks)*100)+'% of the time':'–'):'Starts with the next marked papers.')+(d.ratings&&d.ratings.rated?' · your ratings: markers agree '+d.ratings.agree_pct+'%':'')+'</p>';
var sw=(d.swaps||[]),si=(d.sims||[]);
document.getElementById('week').innerHTML='<h2>Swaps and team simulations</h2>'+(sw.length?'<p><b>Retired (weakest in class, Mondays):</b> '+sw.slice(0,12).map(function(x){return e(x.name)+' ('+e(d.titles[x.track+'/'+x.role]||x.role)+', '+e(x.note)+')'}).join(' · ')+'</p>':'<p class="sub">First swap on Monday: the weakest trainee in each class with 10+ days and 6+ tests is replaced.</p>')+
(si.length?si.map(function(x){var r=x.result;return '<div class="box"><b>Simulation #'+e(x.id)+'</b> · '+e(x.where)+' · '+(r?'team '+e(r.team_score)+'/100':e(x.stage)+', month '+e(x.month)+' of 6')+'<br><span class="sub">'+e(x.team.join(', '))+'</span>'+(r?'<br>'+e(r.summary)+'<br><span class="sub">'+r.members.map(function(mm){return e(mm.name)+' '+e(mm.score)}).join(' · ')+'</span>':'')+'</div>'}).join(''):'<p class="sub">Team simulations start on Wednesdays: four candidates from different roles run a business for six simulated months.</p>');
var groups={};d.students.forEach(function(s){(groups[s.track+'/'+s.role]=groups[s.track+'/'+s.role]||[]).push(s)});
document.getElementById('tables').innerHTML='<p class="sub">Overall = weighted rating of the last 15 marks. Skills are scored on every paper that tests them (highlighted = best in the class; * = fewer than 3 readings). Elsewhere = papers set outside their own business. Honesty = says how sure they are and never invents facts.</p>'+
Object.keys(d.areas||{}).map(function(a,ai){return '<h2>'+e(a)+'</h2>'+d.areas[a].map(function(r){var k='team/'+r,g=groups[k]||[];var lead=g.filter(function(s){return s.rating!=null}).sort(function(x,y){return y.rating-x.rating})[0];
return '<details'+(ai<2?' open':'')+'><summary>'+e(d.titles[k]||r)+' <span class="sub">· '+g.filter(function(s){return s.status!=='live'}).length+' trainees'+(g.length>6?' (cut to 5 on Monday)':'')+((d.ha_roles||[]).indexOf(r)>=0?' · live at House Almanac':'')+(lead?' · leader '+e(lead.name)+' '+e(Math.round(lead.rating)):'')+'</span></summary>'+(g.length?table(k,g):'<p class="sub">Candidates join on the next run.</p>')+'</details>'}).join('')}).join('');
document.getElementById('lessons').innerHTML=d.lessons.map(function(l){return '<details><summary>'+e(l.at.slice(5,16).replace('T',' '))+' · '+e(d.titles[l.track+'/'+l.role]||l.role)+' · '+e(l.format||'lesson')+', '+e(l.difficulty||'medium')+' · '+e(l.where||'home')+' · '+e(l.topic)+'</summary><p>'+(l.scores||[]).map(function(s){return e(s.name)+' '+e(s.score)}).join(' · ')+(l.cost_usd!=null?' · $'+e(l.cost_usd):'')+'</p><p>'+(l.sources||[]).map(function(s){return /^https?:/.test(s.url)?'<a href="'+e(s.url)+'" target="_blank" rel="noopener">'+e(s.title)+'</a> ('+e(s.type)+')':e(s.title)}).join('<br>')+'</p><pre>'+e(l.lesson)+'</pre>'+(l.scenario&&l.format!=='roleplay'?'<p><b>Scenario:</b> '+e(l.scenario)+'</p>':'')+'</details>'}).join('')||'<p class="sub">Nothing marked yet.</p>';
document.getElementById('pbs').innerHTML=Object.keys(d.playbooks).map(function(k){return '<details><summary>'+e(d.titles[k]||k)+'</summary><pre>'+e(d.playbooks[k]||'Nothing yet.')+'</pre></details>'}).join('');
rateCard();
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

// ---------- design challenge (Reece, 15 Dec: "change up the dashboard view ... give it to some of the team to design the best one and i
// can pick from that") ----------
// The leaders of the Website, Brand and Dashboards classes each design the camp page from the live data; Reece picks one at /camp/designs
// and /camp then serves it (the original stays at /camp/classic).
const DESIGNERS = ['website', 'brand', 'data'];
function sampleOf(d) {
  const one = (a, n = 2) => (Array.isArray(a) ? a.slice(0, n) : a);
  return { ...d, students: one(d.students, 3), lessons: one(d.lessons, 2).map(l => ({ ...l, lesson: cut(l.lesson, 200) })), swaps: one(d.swaps, 2), sims: one(d.sims, 1), interviews: one(d.interviews, 1),
    playbooks: Object.fromEntries(Object.entries(d.playbooks || {}).slice(0, 2).map(([k, v]) => [k, cut(v, 200)])), skills: Object.fromEntries(Object.entries(d.skills || {}).slice(0, 2)) };
}
export async function runCampDesign(env, step = inline) {
  const rows = await step.do('pick designers', async () => {
    const lg = await league(env);
    // The best-rated candidate in each class; a class with no marks yet (new roles) sends its first candidate.
    return DESIGNERS.map(role => lg.filter(s => s.role === role && ['active', 'live', 'interview'].includes(s.status) && !String(s.id).endsWith('-0')).sort((a, c) => (c.rating ?? -1) - (a.rating ?? -1))[0]).filter(Boolean)
      .map(s => ({ id: s.id, name: s.name, role: s.role, title: ROLES.team[s.role].title, approach: s.approach, rating: s.rating }));
  });
  const sample = await step.do('sample data', async () => JSON.stringify(sampleOf(await campSnapshot(env, { full: true }))).slice(0, 14000));
  const made = [];
  for (const [i, s] of rows.entries()) {
    const r = await step.do(`design ${i + 1} ${s.name}`, { retries: { limit: 1, delay: '1 minute' }, timeout: '15 minutes' }, async () => {
      const { text } = await claude(env, { model: MODELS.research, maxTokens: 32000, effort: 'medium', meter: 'camp',
        system: `You are ${s.name}, a candidate ${s.title} at an agent training camp. Your approach: ${s.approach}
You have been given a real design job by Reece, the owner and investor: redesign the training camp's live page. He finds the current one dreadful. He is senior and impatient: he wants to see at a glance who is good, who is improving, what needs him (interviews, answers to rate) and what it costs, and only drill into detail when he chooses. Visual, numbers first, plain English, not the workings.`,
        messages: [{ role: 'user', content: `Design and build the page. Return two things:
1. One line starting "RATIONALE:" (max 300 characters): your design idea in plain words.
2. The complete page in one \`\`\`html block: a full HTML document, all CSS and JS inline, no external scripts (Google Fonts allowed), works at phone width (16px gutters, no sideways page scroll) and desktop, light and dark (prefers-color-scheme), body has an explicit background.

Data: the page loads it in the browser. Put exactly <script>/*CAMP_HELPERS*/</script> before your own script: it provides api(path, body) (GET when no body, POST JSON when body; returns a promise of the parsed JSON, or null if locked) and e(s) (HTML-escape). Wrap everything in <div id="app">…</div> and add <div id="locked" style="display:none">Open this page from your camp link once.</div>. Then: api('/camp/data').then(function(d){ if(!d) return; render... }).

The data (this is a trimmed sample of the real shape; the real one has ~100 students and 20 roles):
${sample}

Notes on the data: students[] have rating (overall, 0-100), skills {key:{rating,n}} (labels in d.skills['team/<role>'] as [key,label] pairs), away_rating (in other businesses), honesty, trend, scored, hard, exams, status (active, live = running House Almanac now if id ends "-0" else hired, interview). d.titles maps 'team/<role>' to the role title; d.areas groups roles; d.budget is the money ($ this month vs allowance, today vs today's budget); d.papers_24h counts by format; d.interviews link to /camp/interview/<id>; d.review.summary is the class reviewer's note; d.marker is marking-check stats {double, disagree, plant_checks, plant_fails}; d.ratings {rated, agree_pct}; d.swaps (retired each Monday), d.sims (team simulations, result.team_score), d.lessons (recent papers with scores and sources), d.playbooks (per role).

Must include, somewhere sensible: headline numbers; anything that needs Reece (open interviews with a link; a "Rate an answer" card: GET api('/camp/rate') gives {result_id, role, format, topic, setting, questions[], answers[], scenarios[], plans[], transcript[] or null, situation, stats} or {none:true}; POST api('/camp/rate', {result_id, verdict:'good'|'ok'|'bad', note}) returns {marker_score, agree, stats} — show the result then load the next); every role with its candidates ranked, overall + five skills + elsewhere + honesty, best in role made obvious; who is rising or falling; swaps and simulations; marking checks; recent papers and playbooks available on demand (collapsed). Make it genuinely good to look at.` }] });
      const rationale = (text.match(/RATIONALE:\s*(.+)/) || [])[1] || '';
      const html = (text.match(/```html\s*([\s\S]*?)```/) || [])[1] || '';
      if (!/<html[\s>]/i.test(html) || !html.includes('/*CAMP_HELPERS*/')) throw new Error(`design by ${s.name} came back without a usable page`);
      await kvSet(env, `camp_design_${i + 1}`, JSON.stringify({ at: now(), by: s, rationale: cut(rationale, 400), html }));
      return { n: i + 1, name: s.name, chars: html.length };
    });
    made.push(r);
  }
  await kvSet(env, 'camp_designs_n', String(made.length));
  return { final: `Designs: ${made.map(m => `${m.n} ${m.name}`).join(', ')}`, log: [] };
}
export async function designPage(env, n) {
  const d = JSON.parse(await kvGet(env, `camp_design_${n}`) || 'null');
  if (!d?.html) return null;
  const simLink = `<script>setTimeout(function(){var done=false;document.querySelectorAll('summary,h2,h3').forEach(function(el){if(!done&&/simulation/i.test(el.textContent)){var a=document.createElement('a');a.href='/camp/sims';a.textContent=' Open the simulations →';a.style.cssText='font-weight:600;margin-left:8px';el.appendChild(a);done=true}});var bar=document.createElement('div');bar.style.cssText='position:fixed;right:16px;bottom:16px;display:flex;gap:8px;z-index:9';[['/camp/tests','Tests per day'],['/camp/sims','Simulations']].forEach(function(x){var b=document.createElement('a');b.href=x[0];b.textContent=x[1]+' →';b.style.cssText='background:#9c3f2a;color:#fff;padding:10px 14px;border-radius:8px;text-decoration:none;font:600 14px system-ui;box-shadow:0 2px 8px rgba(0,0,0,.2)';bar.appendChild(b)});document.body.appendChild(bar)},1500)</script>`;
  return d.html.replace('/*CAMP_HELPERS*/', () => KEY_JS).replace(/<\/body>/i, () => `${simLink}</body>`);
}
export async function campPageLive(env) {
  const n = await kvGet(env, 'camp_design_live');
  return (n && await designPage(env, n)) || campPageHtml();
}
export async function designsPageHtml(env) {
  const n = num(await kvGet(env, 'camp_designs_n'));
  const live = await kvGet(env, 'camp_design_live');
  const list = [];
  for (let i = 1; i <= n; i++) { const d = JSON.parse(await kvGet(env, `camp_design_${i}`) || 'null'); if (d) list.push({ i, by: d.by, rationale: d.rationale, at: d.at }); }
  return shell('Pick a design', `<h1>Pick a design for the camp page</h1><p class="sub">The leaders of the Website, Brand and Dashboards classes each designed one from the live data. Open each, then choose. The original stays at <a href="/camp/classic">/camp/classic</a>.</p>
${list.map(x => `<div class="box"><b>Design ${x.i} by ${x.by.name}</b> · ${x.by.title}${x.by.rating != null ? ` (rating ${Math.round(x.by.rating)})` : ' (new to the camp)'}<br><span class="sub">${String(x.by.approach).replace(/[<>&]/g, '')}</span><p>${String(x.rationale).replace(/[<>&]/g, '')}</p><div class="row"><a href="/camp/design/${x.i}" target="_blank"><button>Open</button></a><button class="hire" data-i="${x.i}">${String(live) === String(x.i) ? 'In use ✓' : 'Use this one'}</button></div></div>`).join('') || '<p class="sub">The designs are being made. Check back in a few minutes.</p>'}
<div class="row"><button class="no" data-i="0">${live ? 'Go back to the original' : 'Original in use'}</button></div><p class="sub" id="done"></p>`, `
document.querySelectorAll('button[data-i]').forEach(function(b){b.onclick=function(){api('/camp/design/pick',{n:Number(b.getAttribute('data-i'))}).then(function(r){document.getElementById('done').textContent=r&&r.result||'';setTimeout(function(){location.reload()},900)})}});`);
}
export async function pickDesign(env, n) {
  if (!n) { await kvSet(env, 'camp_design_live', ''); return 'Back to the original page.'; }
  if (!(await designPage(env, n))) return 'No such design.';
  await kvSet(env, 'camp_design_live', String(n));
  await logEvent(env, null, 'camp_design_picked', { n });
  return `Design ${n} is now the camp page.`;
}

// Paper-by-paper view of the planted-answer checks (15 Dec: 22 missed; this shows which plant, which marker and what score).
export async function markerDetail(env, limit = 120) {
  const rows = (await env.DB.prepare(`SELECT id, format, difficulty, role, data_json FROM camp_jobs WHERE stage = 'done' AND id % 4 = 0 AND format != 'drill' AND data_json LIKE '%__junk%' ORDER BY id DESC LIMIT ?`).bind(limit).all()).results;
  return rows.map(j => {
    const d = JSON.parse(j.data_json || '{}');
    const L = d.letters || {}, by = (k, c) => (d.mk?.[k] || []).find(m => m.c === c)?.score;
    const pl = (sid) => L[sid] ? { m: by('m', L[sid]), m2: by('m2', L[sid]), m3: by('m3', L[sid]) } : null;
    const real = Object.entries(L).filter(([sid]) => !sid.startsWith('__')).map(([, c]) => by('m', c)).filter(x => x != null);
    return { id: j.id, format: j.format, difficulty: j.difficulty, role: j.role, gold: pl('__gold'), junk: pl('__junk'), real_avg: real.length ? Math.round(real.reduce((a, c) => a + c, 0) / real.length) : null, senior: !!d.need3 };
  });
}

// ---------- team simulations, month by month (Reece, 16 Dec: "be able to see what they did and why they score so poor") ----------
export async function simList(env) {
  return (await env.DB.prepare(`SELECT id, created_at, setting, stage, month, team_json, result_json FROM camp_sims ORDER BY id DESC LIMIT 30`).all().catch(() => ({ results: [] }))).results
    .map(x => ({ id: x.id, at: x.created_at, where: settingText(x.setting, 'team'), stage: x.stage, month: x.month, team: JSON.parse(x.team_json || '[]').map(m => ({ name: m.name, title: m.title })), result: JSON.parse(x.result_json || 'null') }));
}
export async function simDetail(env, id) {
  const x = await env.DB.prepare(`SELECT * FROM camp_sims WHERE id = ?`).bind(id).first();
  if (!x) return null;
  const st = JSON.parse(x.state_json || '{}');
  return { id: x.id, at: x.created_at, where: settingText(x.setting, 'team'), stage: x.stage, month: x.month, error: x.error, team: JSON.parse(x.team_json || '[]').map(m => ({ id: m.id, name: m.name, title: m.title, approach: m.approach })),
    world: st.world || null, months: st.months || [], pending: st.pending || null, unit: st.unit || 'month', so_far: st.so_far || null, outcome: st.outcome || null, result: JSON.parse(x.result_json || 'null') };
}
export function simsPageHtml() {
  return shell('Team simulations', `<p class="sub"><a href="/camp">← Camp</a></p><h1>Team simulations</h1><p class="sub">Every Wednesday three teams of four run a business against a game master who plays the market, a quarter at a time, until it fails, reaches its goal or five years pass. Mistakes are part of it: each person's lesson goes into their notebook and the team's lessons go to the next teams. Tap a simulation to see every month: what each person decided, what happened and how it was scored.</p><div id="list">Loading…</div><div id="one"></div>`, `
function money(v){return v==null?'–':'£'+Math.round(v).toLocaleString('en-GB')}
function spark(ms,key,col){var v=ms.map(function(m){return (m.result||{})[key]||0});if(!v.length)return '';var mx=Math.max.apply(null,v.concat([1])),mn=Math.min.apply(null,v.concat([0]));var w=220,h=48,pts=v.map(function(x,i){return (v.length<2?w/2:i*(w/(v.length-1)))+','+(h-4-(x-mn)/(mx-mn||1)*(h-8))}).join(' ');return '<svg viewBox="0 0 '+w+' '+h+'" width="'+w+'" height="'+h+'" role="img"><polyline fill="none" stroke="'+col+'" stroke-width="2.5" points="'+pts+'"/></svg>'}
function show(id){api('/camp/sim/'+id+'/data').then(function(s){if(!s)return;var r=s.result,ms=s.months||[];var w=s.world||{};
var U=s.unit==='quarter'?'Quarter':'Month',OUT={failed:'failed',goal_reached:'goal reached',time_up:'five years up',stopped:'stopped early (technical fault)'};
var h='<div class="box"><h2>Simulation #'+e(s.id)+(r?' · team '+e(r.team_score)+'/100':' · '+e(s.stage)+', '+U.toLowerCase()+' '+e(s.month))+(s.outcome?' · <b>'+e(OUT[s.outcome]||s.outcome)+'</b> after '+e(s.month)+' '+U.toLowerCase()+'s':'')+'</h2><p class="sub">Set in '+e(s.where)+'</p>'+(w.business?'<p><b>The business:</b> '+e(w.business)+'</p><p><b>The market:</b> '+e(w.market)+'</p><p><b>Starting cash:</b> '+money(w.cash_gbp)+' · <b>Goal:</b> '+e(w.goal)+'</p>':'')+'</div>';
if(r){h+='<div class="box"><h2>How they were scored</h2><p>'+e(r.summary)+'</p><p class="sub">Each person\\'s mark = the average of their own score and the team score ('+e(r.team_score)+').</p>'+r.members.map(function(m){return '<p><b>'+e(m.name)+'</b> · '+e(m.title)+' · own score '+e(m.score)+' → mark '+Math.round((m.score+r.team_score)/2)+'<br><span class="sub">'+e(m.feedback)+'</span>'+(m.lesson?'<br><b>Lesson:</b> '+e(m.lesson):'')+'</p>'}).join('')+((r.lessons||[]).length?'<h3>Lessons passed to the next teams</h3><ul>'+r.lessons.map(function(l){return '<li>'+e(l)+'</li>'}).join('')+'</ul>':'')+'</div>'}
if(s.so_far)h+='<div class="box"><b>The story so far:</b> '+e(s.so_far)+'</div>';
if(ms.length){h+='<div class="box"><h2>At a glance</h2><div class="row"><div><span class="sub">Revenue</span><br>'+spark(ms,'revenue_gbp','#4a7a4f')+'</div><div><span class="sub">Cash</span><br>'+spark(ms,'cash_gbp','#9c3f2a')+'</div><div><span class="sub">Customers</span><br>'+spark(ms,'customers','#3b5b8a')+'</div></div><div class="wrap"><table><tr><th>'+U+'</th><th class="num">Revenue</th><th class="num">Costs</th><th class="num">Cash</th><th class="num">Customers</th></tr>'+ms.map(function(m,i){var x=m.result||{};return '<tr><td>'+(i+1)+'</td><td class="num">'+money(x.revenue_gbp)+'</td><td class="num">'+money(x.costs_gbp)+'</td><td class="num">'+money(x.cash_gbp)+'</td><td class="num">'+e(x.customers==null?'–':x.customers)+'</td></tr>'}).join('')+'</table></div></div>';
h+=ms.map(function(m,i){var x=m.result||{};return '<details'+(i===ms.length-1?' open':'')+'><summary><b>'+U+' '+(i+1)+(s.unit==='quarter'?' (year '+(Math.floor(i/4)+1)+')':'')+'</b> · revenue '+money(x.revenue_gbp)+' · cash '+money(x.cash_gbp)+'</summary>'+s.team.map(function(p){var d=(m.decisions||{})[p.id];return '<p><b>'+e(p.name)+'</b> ('+e(p.title)+')'+(d?' · spends '+money(d.spend_gbp):'')+'<br>'+(d?e(d.decisions)+(d.expect?'<br><span class="sub">Expected: '+e(d.expect)+'</span>':''):'<span class="sub">No decision</span>')+'</p>'}).join('')+'<p class="box"><b>What happened:</b> '+e(x.story)+'</p></details>'}).join('')}
else h+='<p class="sub">No months played yet.</p>';
if(s.error)h+='<p class="sub">Error: '+e(s.error)+'</p>';
document.getElementById('one').innerHTML=h;document.getElementById('one').scrollIntoView({behavior:'smooth'})})}
api('/camp/sims/data').then(function(list){if(!list)return;document.getElementById('list').innerHTML=list.length?list.map(function(s){var r=s.result;return '<div class="box"><a href="#'+s.id+'" data-id="'+s.id+'"><b>Simulation #'+e(s.id)+'</b></a> · '+e(s.at.slice(0,10))+' · '+(r?'team <b>'+e(r.team_score)+'</b>/100'+(r.outcome?' · '+e(r.outcome.replace('_',' '))+' after '+e(r.turns)+' '+e(r.unit||'month')+'s':''):e(s.stage)+', turn '+e(s.month))+'<br><span class="sub">'+e(s.team.map(function(m){return m.name+' ('+m.title+')'}).join(', '))+'</span>'+(r?'<br>'+e(r.summary):'')+'</div>'}).join(''):'<p class="sub">None yet: they start on Wednesdays.</p>';
document.querySelectorAll('a[data-id]').forEach(function(a){a.onclick=function(){show(a.getAttribute('data-id'))}});var h=location.hash.replace('#','');if(/^\\d+$/.test(h))show(h);});`);
}

// One-off (16 Dec): marks from the first three simulations (harsh market, self-set stretch goals) count for 0.5 instead of 2.
// 18 Dec: the first round starts that evening; $37 had already gone on class papers, so that day's ceiling is $67.
export async function oneDayCaps(env) {
  if (!(await kvGet(env, 'camp_daily_cap_usd_2026-12-18'))) await kvSet(env, 'camp_daily_cap_usd_2026-12-18', '67');
}
export async function simRecalibrate(env) {
  if ((await kvGet(env, 'camp_sim_recal')) === '1') return false;
  const ids = (await env.DB.prepare(`SELECT DISTINCT student_id FROM camp_results WHERE format = 'sim' AND weight = 2`).all()).results.map(r => r.student_id);
  const stmts = [env.DB.prepare(`UPDATE camp_results SET weight = 0.5 WHERE format = 'sim' AND weight = 2`)];
  for (const id of ids) stmts.push(env.DB.prepare(`UPDATE camp_students SET avg_score = (SELECT round(sum(score * weight) / sum(weight), 1) FROM (SELECT score, coalesce(weight, 1) weight FROM camp_results WHERE student_id = ? ORDER BY id DESC LIMIT 15)) WHERE id = ?`).bind(id, id));
  await env.DB.batch(stmts);
  await kvSet(env, 'camp_sim_recal', '1');
  await logEvent(env, null, 'camp_sim_recal', { students: ids.length });
  return true;
}

// ---------- tests per day and in total (Reece, 18 Dec: "a breakdown and number i can view to see exams each day and cumulative") ----------
export async function testsData(env) {
  const since = new Date(Date.now() - 13 * 86400e3).toISOString().slice(0, 10);
  const days = (await env.DB.prepare(`SELECT substr(created_at, 1, 10) d, format f, count(*) n FROM camp_jobs WHERE created_at >= ? AND stage = 'done' GROUP BY d, f ORDER BY d`).bind(since).all()).results;
  const marksDay = (await env.DB.prepare(`SELECT substr(at, 1, 10) d, count(*) n FROM camp_results WHERE at >= ? GROUP BY d ORDER BY d`).bind(since).all()).results;
  const today = new Date().toISOString().slice(0, 10), wk = new Date(Date.now() - 7 * 86400e3).toISOString();
  const per = (await env.DB.prepare(`SELECT student_id id, count(*) total, sum(CASE WHEN at >= ? THEN 1 ELSE 0 END) today, sum(CASE WHEN at >= ? THEN 1 ELSE 0 END) week, max(at) last,
      sum(CASE WHEN format = 'exam' THEN 1 ELSE 0 END) exams, sum(CASE WHEN format = 'roleplay' THEN 1 ELSE 0 END) roleplays, sum(CASE WHEN format = 'case' THEN 1 ELSE 0 END) cases, sum(CASE WHEN format = 'sim' THEN 1 ELSE 0 END) sims
    FROM camp_results GROUP BY student_id`).bind(today, wk).all()).results;
  const byId = Object.fromEntries(per.map(r => [r.id, r]));
  const students = (await env.DB.prepare(`SELECT id, role, name, status, created_at FROM camp_students WHERE status != 'retired'`).all()).results.filter(s => ROLES.team[s.role]);
  const roles = Object.fromEntries(Object.entries(ROLES.team).map(([r, R]) => [r, { title: R.title, candidates: [] }]));
  for (const s of students) { const x = byId[s.id] || {}; roles[s.role].candidates.push({ name: s.name, status: s.status, joined: s.created_at?.slice(0, 10), total: x.total || 0, today: x.today || 0, week: x.week || 0, exams: x.exams || 0, roleplays: x.roleplays || 0, cases: x.cases || 0, sims: x.sims || 0, last: x.last || null }); }
  for (const r of Object.values(roles)) r.candidates.sort((a, c) => c.total - a.total);
  return { days, marks_day: marksDay, roles, areas: AREAS, budget: await campBudget(env) };
}
export function testsPageHtml() {
  return shell('Tests', `<p class="sub"><a href="/camp">← Camp</a></p><h1>Tests</h1><p class="sub">How many tests the camp marks each day, and how many each candidate has sat today, this week and in total. A class sits each paper together, so every candidate in a class gets the same papers. Classes still settling in (anyone under 15 marks in two weeks) get up to 8 papers a day; settled classes get 2, plus personal drills.</p><div id="sum"></div><div id="days"></div><div id="roles"></div>`, `
api('/camp/tests/data').then(function(d){if(!d)return;var b=d.budget;
var tot=d.marks_day.reduce(function(a,x){return a+x.n},0);
document.getElementById('sum').innerHTML='<div class="cards">'+[['Marks today',(d.marks_day.filter(function(x){return x.d===new Date().toISOString().slice(0,10)})[0]||{n:0}).n],['Marks, last 14 days',tot],['Spent today','$'+b.camp_today_usd+' of $'+b.today_budget_usd],['This month','$'+b.camp_month_usd]].map(function(c){return '<div class="card"><span>'+c[0]+'</span><b>'+e(c[1])+'</b></div>'}).join('')+'</div>';
var dd={},fm={};d.days.forEach(function(x){(dd[x.d]=dd[x.d]||{})[x.f]=x.n;fm[x.f]=1});var F=Object.keys(fm);var M={};d.marks_day.forEach(function(x){M[x.d]=x.n});
document.getElementById('days').innerHTML='<h2>Papers finished per day</h2><div class="wrap"><table><tr><th>Day</th>'+F.map(function(f){return '<th class="num">'+e(f)+'</th>'}).join('')+'<th class="num">Papers</th><th class="num">Marks</th></tr>'+Object.keys(dd).sort().reverse().map(function(k){var r=dd[k],t=F.reduce(function(a,f){return a+(r[f]||0)},0);return '<tr><td>'+e(k)+'</td>'+F.map(function(f){return '<td class="num">'+(r[f]||'')+'</td>'}).join('')+'<td class="num"><b>'+t+'</b></td><td class="num">'+(M[k]||0)+'</td></tr>'}).join('')+'</table></div>';
document.getElementById('roles').innerHTML='<h2>Each candidate</h2>'+Object.keys(d.areas).map(function(a){return '<h3>'+e(a)+'</h3>'+d.areas[a].map(function(r){var R=d.roles[r];if(!R)return '';var low=R.candidates.filter(function(c){return c.week<10&&c.status!=='live'}).length;return '<details><summary>'+e(R.title)+' <span class="sub">· today '+R.candidates.reduce(function(s,c){return s+c.today},0)+' marks · this week '+R.candidates.reduce(function(s,c){return s+c.week},0)+(low?' · '+low+' under 10 this week':'')+'</span></summary><div class="wrap"><table><tr><th>Candidate</th><th class="num">Today</th><th class="num">7 days</th><th class="num">Total</th><th class="num">Exams</th><th class="num">Cases</th><th class="num">Role-plays</th><th class="num">Sims</th><th>Last marked</th></tr>'+R.candidates.map(function(c){return '<tr><td>'+e(c.name)+(c.status==='live'?' <span class="tag live">live</span>':'')+'<div class="sub small">joined '+e(c.joined)+'</div></td><td class="num">'+c.today+'</td><td class="num">'+c.week+'</td><td class="num"><b>'+c.total+'</b></td><td class="num">'+c.exams+'</td><td class="num">'+c.cases+'</td><td class="num">'+c.roleplays+'</td><td class="num">'+c.sims+'</td><td class="sub">'+(c.last?e(c.last.slice(5,16).replace('T',' ')):'–')+'</td></tr>'}).join('')+'</table></div></details>'}).join('')}).join('');});`);
}

// ---------- the simulation runner (18 Dec: "Do they really need an hour? Can it not go faster?") ----------
// Simulations used to move one stage per 30-minute camp run (a quarter took an hour). This runner owns them instead: every 3 minutes it
// collects finished batches and sends the next stage, still through the half-price Batch API, so a quarter takes roughly 5-10 minutes.
// The cron starts one runner per 30-minute slot; each loops for up to ~27 minutes, so two never overlap.
export async function simStep(env) {
  const out = { ingested: 0, submitted: 0, waiting: 0 };
  const list = JSON.parse(await kvGet(env, 'camp_sim_batches') || '[]');
  const keep = [];
  for (const bt of list) {
    let info;
    try { info = await batchGet(env, bt.id); } catch { keep.push(bt); continue; }
    if (info.processing_status !== 'ended') { keep.push(bt); out.waiting++; continue; }
    if (info.results_url) out.ingested += await ingestSims(env, bt.id, info.results_url);
    // Anything the batch didn't answer goes back a stage.
    await env.DB.prepare(`UPDATE camp_sims SET stage = CASE stage WHEN 'briefing' THEN 'brief' WHEN 'deciding' THEN 'decide' WHEN 'resolving' THEN 'resolve' WHEN 'scoring' THEN 'score' ELSE stage END, batch_id = NULL, tries = tries + 1 WHERE batch_id = ?`).bind(bt.id).run();
  }
  await kvSet(env, 'camp_sim_batches', JSON.stringify(keep));
  await simRepair(env);
  await ensureSims(env);
  const b = await campBudget(env);
  const sims = b.ok ? await simReady(env) : [];
  const requests = [], ready = [];
  for (const sim of sims) { try { const r = await simRequests(env, sim); if (r.length) { requests.push(...r); ready.push(sim); } } catch (e) { await env.DB.prepare(`UPDATE camp_sims SET stage = 'failed', error = ? WHERE id = ?`).bind(String(e).slice(0, 300), sim.id).run(); } }
  if (requests.length) {
    const bt = await batchCreate(env, requests);
    await env.DB.batch(ready.map(sim => env.DB.prepare(`UPDATE camp_sims SET stage = ?, batch_id = ?, updated_at = ? WHERE id = ?`).bind(SIM_WAIT[sim.stage], bt.id, now(), sim.id)));
    keep.push({ id: bt.id, at: now(), n: requests.length });
    await kvSet(env, 'camp_sim_batches', JSON.stringify(keep));
    out.submitted = requests.length;
  }
  const active = num(await env.DB.prepare(`SELECT count(*) n FROM camp_sims WHERE stage IN ${activeSimStages}`).first('n'));
  out.idle = !active && !keep.length;
  out.budget_ok = b.ok;
  return out;
}
export async function runSimRunner(env, step) {
  const log = [];
  for (let i = 0; i < 9; i++) {
    const r = await step.do(`sim step ${i}`, { retries: { limit: 1, delay: '30 seconds' } }, async () => simStep(env));
    if (r.ingested || r.submitted) log.push(`${i}: in ${r.ingested}, out ${r.submitted}`);
    if (r.idle || (!r.budget_ok && !r.waiting)) break;
    if (i < 8) await step.sleep(`wait ${i}`, '3 minutes');
  }
  return { final: log.join('; ') || 'nothing to do' };
}
