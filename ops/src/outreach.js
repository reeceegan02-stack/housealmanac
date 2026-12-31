import { AGENT_PRICES, AGENT_UNFRAMED, PAPER_UNFRAMED, sampleIsUnframed } from './pricing.js';
// Estate-agent growth engine: finds agencies, emails them, follows up. Runs every weekday in a
// Workflow (long-running), started by the cron at 10:00 UK.
// PECR: only limited companies / LLPs, at an email address they publish themselves, sender
// identified, and an opt-out in every email. Every address is checked on the agency's own
// website before we email it (no guessed addresses, fewer bounces).
import { WorkflowEntrypoint } from 'cloudflare:workers';
import { claude, MODELS, webSearchTool, parseJson } from './claude.js';
import { kvGet, kvSet, now, logEvent, extractJson, ensureSchema, BRAND } from './util.js';
import { sendMail } from './mail.js';
import { outreachPaused, outreachPerDayOverride, creditReserveHit, onHold } from './controls.js';
import { pickVariant, FIRST_SQL, FOLLOW_SQL } from './variants.js';
import { checkPublished, hasLegalForm } from './verify.js';

// Worked through in order; each run moves on to the next area when the pool runs low.
export const AREAS = [
  'Didsbury, Manchester', 'Chorlton, Manchester', 'Manchester city centre', 'Sale, Trafford', 'Altrincham and Hale', 'Stockport', 'Bramhall',
  'Cheadle and Cheadle Hulme', 'Heaton Moor and Heaton Chapel', 'Marple', 'Prestwich and Whitefield', 'Bury', 'Ramsbottom', 'Bolton', 'Horwich',
  'Wigan', 'Leigh', 'Salford', 'Worsley and Walkden', 'Eccles', 'Urmston', 'Stretford', 'Swinton', 'Oldham', 'Saddleworth', 'Rochdale',
  'Littleborough', 'Middleton', 'Ashton-under-Lyne', 'Stalybridge', 'Hyde', 'Denton', 'Glossop', 'Wilmslow', 'Knutsford', 'Macclesfield',
  'Northwich', 'Warrington', 'Chester', 'Crewe and Nantwich', 'Preston', 'Chorley', 'Blackburn', 'Burnley', 'Clitheroe', 'Lancaster',
  'Lytham St Annes', 'Southport', 'Ormskirk', 'Liverpool', 'Crosby and Formby', 'Wirral', 'St Helens', 'Huddersfield', 'Holmfirth',
  'Halifax', 'Leeds', 'Harrogate', 'Ilkley', 'Skipton', 'York', 'Wakefield', 'Sheffield', 'Chesterfield', 'Buxton', 'Derby',
  'Nottingham', 'Leicester', 'Birmingham', 'Solihull', 'Sutton Coldfield', 'Stratford-upon-Avon', 'Cheltenham', 'Bath', 'Bristol',
  'Oxford', 'Cambridge', 'Norwich', 'Reading', 'Guildford', 'Brighton', 'Cardiff', 'Newcastle upon Tyne', 'Durham',
  // Added 17 Dec 2026 (the list was about to repeat itself). England and Wales only.
  'Beverley and Hull', 'Scarborough and Whitby', 'Doncaster', 'Barnsley', 'Rotherham', 'Keighley and Bingley', 'Darlington', 'Sunderland',
  'Hexham and Corbridge', 'Carlisle', 'Kendal and Windermere', 'Lincoln', 'Newark-on-Trent', 'Grantham and Stamford', 'Mansfield',
  'Loughborough', 'Market Harborough', 'Northampton', 'Kettering', 'Peterborough', 'Stafford', 'Stoke-on-Trent and Newcastle-under-Lyme',
  'Lichfield', 'Shrewsbury', 'Telford', 'Ludlow', 'Hereford', 'Worcester', 'Malvern', 'Wolverhampton', 'Walsall', 'Dudley and Stourbridge',
  'Coventry', 'Leamington Spa and Warwick', 'Rugby', 'Banbury', 'Bicester', 'Abingdon and Didcot', 'Milton Keynes', 'Bedford', 'Luton',
  'St Albans', 'Hitchin and Letchworth', 'Hertford and Ware', 'Chelmsford', 'Colchester', 'Southend-on-Sea', 'Brentwood', 'Ipswich',
  'Bury St Edmunds', 'Kings Lynn', 'Ely', 'Maidstone', 'Tunbridge Wells and Tonbridge', 'Sevenoaks', 'Canterbury and Whitstable',
  'Hastings and St Leonards', 'Eastbourne', 'Lewes', 'Worthing', 'Chichester', 'Horsham', 'Reigate and Redhill', 'Epsom', 'Woking', 'Farnham',
  'Basingstoke', 'Winchester', 'Southampton', 'Portsmouth and Southsea', 'Salisbury', 'Bournemouth and Poole', 'Dorchester and Weymouth',
  'Newbury', 'Maidenhead and Windsor', 'High Wycombe', 'Swindon', 'Cirencester and Stroud', 'Gloucester', 'Taunton', 'Wells and Glastonbury',
  'Weston-super-Mare', 'Exeter', 'Torquay and Newton Abbot', 'Plymouth', 'Barnstaple', 'Truro and Falmouth', 'St Austell',
  'Swansea', 'Newport', 'Bridgend', 'Abergavenny and Monmouth', 'Carmarthen', 'Wrexham', 'Llandudno and Colwyn Bay',
  'Walthamstow, London', 'Ealing, London', 'Crystal Palace, London', 'Richmond upon Thames', 'Bromley',
  // Added 29 Dec 2026 (Reece: "I think we need to do more emails"): more towns so the pool never runs dry. England and Wales only.
  'Islington, London', 'Clapham and Battersea, London', 'Wimbledon, London', 'Putney, London', 'Fulham, London', 'Chiswick, London',
  'Hampstead and Highgate, London', 'Muswell Hill and Crouch End, London', 'Greenwich and Blackheath, London', 'Dulwich, London',
  'Wandsworth, London', 'Harrow', 'Enfield', 'Barnet', 'Kingston upon Thames', 'Sutton', 'Croydon', 'Romford', 'Wanstead and Woodford',
  'Hackney, London', 'Stoke Newington, London', 'Ilford', 'Bexleyheath', 'Orpington', 'Twickenham', 'Hounslow', 'Uxbridge',
  'Watford', 'Harpenden', 'Berkhamsted and Tring', 'Amersham and Chesham', 'Beaconsfield and Gerrards Cross', 'Aylesbury', 'Marlow and Henley-on-Thames',
  'Wokingham', 'Bracknell', 'Camberley', 'Fleet and Farnborough', 'Godalming', 'Dorking', 'Leatherhead', 'Esher and Cobham', 'Weybridge',
  'Crawley', 'East Grinstead', 'Haywards Heath', 'Burgess Hill', 'Bognor Regis', 'Littlehampton and Arundel', 'Petersfield', 'Alton',
  'Andover', 'Romsey', 'Lymington and New Milton', 'Fareham', 'Havant and Emsworth', 'Isle of Wight', 'Christchurch', 'Wimborne',
  'Shaftesbury and Gillingham', 'Sherborne and Yeovil', 'Frome', 'Bradford on Avon and Trowbridge', 'Chippenham', 'Devizes', 'Marlborough',
  'Tewkesbury', 'Evesham', 'Bromsgrove', 'Redditch', 'Kidderminster', 'Tamworth', 'Burton upon Trent', 'Ashbourne', 'Matlock and Bakewell',
  'Belper', 'Ilkeston', 'Beeston and West Bridgford', 'Southwell', 'Retford and Worksop', 'Gainsborough', 'Louth', 'Boston', 'Spalding',
  'Oakham and Uppingham', 'Melton Mowbray', 'Hinckley', 'Nuneaton', 'Daventry', 'Wellingborough', 'Huntingdon and St Neots', 'St Ives, Cambridgeshire',
  'Saffron Walden', 'Bishops Stortford', 'Stevenage', 'Braintree and Witham', 'Maldon', 'Billericay', 'Felixstowe', 'Woodbridge',
  'Sudbury, Suffolk', 'Diss and Harleston', 'Wymondham', 'Holt and Cromer', 'Great Yarmouth', 'Lowestoft', 'Ashford, Kent', 'Folkestone',
  'Faversham', 'Rochester and Chatham', 'Dartford', 'Gravesend', 'Rye and Tenterden', 'Deal and Sandwich', 'Margate and Broadstairs',
  'Bridgwater', 'Minehead', 'Tiverton', 'Honiton and Sidmouth', 'Exmouth', 'Totnes and Dartmouth', 'Tavistock', 'Bideford', 'Okehampton',
  'Penzance', 'Bodmin and Wadebridge', 'Launceston', 'Newquay', 'Bude', 'Ross-on-Wye', 'Leominster', 'Oswestry', 'Whitchurch, Shropshire',
  'Market Drayton', 'Nantwich', 'Congleton', 'Sandbach', 'Leek', 'Stone', 'Uttoxeter', 'Cannock', 'Kenilworth', 'Henley-in-Arden',
  'Shipston-on-Stour', 'Chipping Norton', 'Witney', 'Thame', 'Wantage', 'Wallingford', 'Hungerford', 'Lancing and Shoreham', 'Seaford',
  'Ripon', 'Thirsk', 'Northallerton', 'Malton', 'Pickering', 'Selby', 'Goole', 'Pontefract', 'Otley', 'Wetherby', 'Pudsey and Horsforth',
  'Brighouse', 'Hebden Bridge', 'Penistone', 'Bridlington', 'Driffield', 'Grimsby and Cleethorpes', 'Scunthorpe', 'Hartlepool',
  'Stockton-on-Tees', 'Middlesbrough', 'Yarm', 'Guisborough', 'Bishop Auckland', 'Barnard Castle', 'Morpeth', 'Alnwick', 'Tynemouth and Whitley Bay',
  'Gateshead', 'Ponteland', 'Penrith', 'Keswick', 'Cockermouth', 'Ulverston', 'Barrow-in-Furness', 'Morecambe', 'Garstang', 'Poulton-le-Fylde',
  'Blackpool', 'Fleetwood', 'Accrington', 'Rawtenstall and Rossendale', 'Darwen', 'Nelson and Colne', 'Leyland', 'Skelmersdale', 'Widnes and Runcorn',
  'Frodsham', 'Neston', 'Prescot', 'Newton-le-Willows', 'Atherton and Tyldesley', 'Golborne and Lowton', 'Haslingden', 'Mossley', 'Hazel Grove and Poynton',
  'Romiley', 'New Mills', 'Hayfield', 'Whaley Bridge', 'Holywell and Mold', 'Ruthin and Denbigh', 'Rhyl and Prestatyn', 'Bangor', 'Caernarfon',
  'Aberystwyth', 'Cardigan', 'Haverfordwest', 'Tenby', 'Llanelli', 'Neath and Port Talbot', 'Cowbridge', 'Penarth', 'Barry', 'Caerphilly',
  'Pontypridd', 'Cwmbran', 'Chepstow', 'Brecon', 'Llandrindod Wells', 'Newtown and Welshpool',
];
export const FOLLOWUPS_PER_DAY = 15; // the MD, 15 Dec 2026 (actions 24, 31, 34 and 41): they had been running at 22-50 a day

const FREE_MAIL = /@(gmail|googlemail|hotmail|outlook|live|yahoo|icloud|me|aol|btinternet|sky|virginmedia|talktalk)\./i;
const CHAINS = /(purplebricks|connells|your ?move|reeds ?rains|countrywide|bairstow|haart|foxtons|savills|knight ?frank|strutt|hamptons|chestertons|winkworth|leaders|yopa|ewemove|doorsteps|emoov|zoopla|rightmove|onthemarket)/i;

const today = () => new Date().toISOString().slice(0, 10);
const addDays = (d, n) => new Date(Date.parse(d) + n * 86400e3).toISOString().slice(0, 10);
const domainOf = (email) => String(email || '').toLowerCase().split('@')[1] || '';
// Agencies plan completions, not Christmas: from mid-December the pitch is the new year's completions (the MD's action #2).
export const completingWhen = (d = new Date()) => (d >= new Date('2026-12-17T00:00:00Z') && d < new Date('2027-01-25T00:00:00Z') ? 'in January' : 'soon');

// ---------- free framed samples ----------
// Reece's rule: 5 free framed samples, plus one more for every agency that becomes a paying customer.
export async function samplesStatus(env) {
  const base = Number(env.FREE_SAMPLES_CAP || 5);
  const used = (await env.DB.prepare(`SELECT count(*) n FROM orders WHERE source = 'agent-sample' AND status != 'cancelled'`).first()).n;
  const paying = (await env.DB.prepare(`SELECT count(DISTINCT p.domain) n FROM orders o JOIN prospects p
      ON p.domain = lower(substr(o.email, instr(o.email, '@') + 1))
      WHERE o.amount_pence > 0 AND o.status NOT IN ('cancelled') AND o.source != 'agent-sample' AND o.email IS NOT NULL`).first()).n;
  const cap = base + paying;
  return { cap, used, paying, left: Math.max(0, cap - used) };
}

// ---------- templates ----------
export function firstEmail(p, offerSample) {
  const offer = offerSample
    ? `If it's useful, I'll make one free for a buyer completing with you${completingWhen() === 'in January' ? ' in January' : ' this month'}, so you can see it in person before deciding anything. Just reply with their new address.`
    : `If it's useful, reply with the new address of a buyer completing with you and I'll email you a free proof of their print within 2 working days, so you can see exactly what they'd get before ordering anything.`;
  return {
    subject: `A completion gift for ${p.agency} buyers`,
    text: `Hi ${p.agency} team,

I run House Almanac, a Manchester business that makes A3 prints of a home's history, framed or unframed: the street on a historic Ordnance Survey map, the same spot today, a short history and timeline, and a message from you.

For agents, each print carries your logo and a QR code to your review page, and arrives at your branch ready for key handover. It's ${AGENT_PRICES}.

There's an example and the details here: https://housealmanac.co.uk/agents

${offer}

Best wishes,
Reece Egan-Sheath
House Almanac · hello@housealmanac.co.uk · housealmanac.co.uk

If this isn't for you, reply "no thanks" and I won't email again.`,
  };
}

// offerSample: only for agencies first emailed before 16:00 9 Nov, whose intro offered a free framed print for a buyer
// (office_json.offer = 'buyer_sample'). Everyone else was offered a free proof, so that's what the follow-up repeats.
export function followUpEmail(p, offerSample) {
  const offer = offerSample
    ? `The offer of a free framed print for one of your buyers still stands. Reply with their new address and I'll send you a proof within 2 working days.`
    : `Reply with the new address of any buyer completing with you and I'll send you a free proof of their print within 2 working days.`;
  return {
    subject: `Re: A completion gift for ${p.agency} buyers`,
    text: `Hi ${p.agency} team,

Just bringing this back to the top of your inbox. ${offer}

Prices: ${AGENT_PRICES}. Example and details: https://housealmanac.co.uk/agents

Reece
House Almanac · hello@housealmanac.co.uk

If this isn't for you, reply "no thanks" and I won't email again.`,
  };
}


// What we offer for the agency's own office print. order = the preview order (decides old vs new sample offer).
function officeOffer(env, order, offerFree, short = false) {
  if (offerFree && order && sampleIsUnframed(order)) { // free and unframed only: no £30 framing in any new email (actions #127/#133)
    return short
      ? `If you'd like it for the branch, reply "yes" and I'll post it to you free as an unframed A3 print.`
      : `If you'd like it for the branch, just reply "yes" and I'll post it to you free as an unframed A3 print on ${PAPER_UNFRAMED}.`;
  }
  if (offerFree) return short ? `If you'd like it framed for the branch, reply "yes" and it's yours, free.` : `If you'd like it framed for the branch, just reply "yes" and I'll send it to you framed, free of charge.`;
  const price = AGENT_UNFRAMED ? '£75 framed or £39 unframed, delivered' : '£75 delivered';
  return short ? `If you'd like it for the branch, it's ${price}; reply "yes".` : `If you'd like it for the branch, it's ${price}. Just reply "yes".`;
}

const areaName = (p) => String(p.area || '').split(',')[0].trim() || 'your area';

// First email with the agency's own office print attached (Reece's idea, 9 Nov 2026).
// Three versions are being tested from 7 Dec 2026 (variants.js): A is the original, B is short with one ask,
// C has a curiosity subject and leads with the reviews benefit for agents. The follow-up replies in the same thread.
export function officePreviewEmail(p, street, offerFree, env, order, variant = 'A') {
  const sign = `Best wishes,
Reece Egan-Sheath
House Almanac · hello@housealmanac.co.uk · housealmanac.co.uk

If this isn't for you, reply "no thanks" and I won't email again.`;
  if (variant === 'B') return {
    subject: `Your office on ${street}, around 1900`,
    text: `Hi ${p.agency} team,

I made this for your office: ${street} on the Ordnance Survey map from around 1900, the same spot today, and a short history of the street. It's below.

${officeOffer(env, order, offerFree, true)}

We make the same print for buyers' new homes as a completion gift, with your logo on it: ${AGENT_PRICES}. Details: https://housealmanac.co.uk/agents

${sign}`,
  };
  if (variant === 'C') return {
    subject: `What ${street} looked like around 1900`,
    text: `Hi ${p.agency} team,

Here's your office's street on the Ordnance Survey map from around 1900, next to the same spot today, with a short history. I made it as a print for you (below).

Agents give these to buyers as a completion gift: the story of their new home, with your logo and a QR code to your reviews page. It goes on the wall, gets shown to every visitor, and the QR code makes leaving a review easy. ${AGENT_PRICES[0].toUpperCase() + AGENT_PRICES.slice(1)}.

Send me a buyer's new address and I'll email you a free proof of their print first, so you can see it before ordering anything. Details: https://housealmanac.co.uk/agents

${officeOffer(env, order, offerFree)}

${sign}`,
  };
  return {
    subject: `The history of ${street}, for ${p.agency}`,
    text: `Hi ${p.agency} team,

I run House Almanac, a Manchester business that makes A3 prints of a home's history. To show you what they look like, I made one for your office on ${street}. It's below.

Each print has the street on a historic Ordnance Survey map, the same spot today, a short history and timeline, and a personal message.

${officeOffer(env, order, offerFree)}

For your buyers, we make the same thing for their new home as a completion gift, with your logo and a QR code to your reviews: ${AGENT_PRICES}. Send me a buyer's new address and I'll email you a free proof first. Details: https://housealmanac.co.uk/agents

${sign}`,
  };
}

// firstSubject: the subject of the first email (stored on the prospect), so the follow-up stays in the same thread.
export function officeFollowUpEmail(p, street, offerFree, env, order, firstSubject) {
  return {
    subject: `Re: ${firstSubject || `The history of ${street}, for ${p.agency}`}`,
    text: `Hi ${p.agency} team,

Just checking the print of ${street} reached you (it was in my last email). ${officeOffer(env, order, offerFree, true)}

And if you have a buyer completing ${completingWhen()}, send me their new address and I'll email you a free proof of their print (then it's ${AGENT_UNFRAMED ? '£75 framed or £39 unframed' : '£75'}, paid per print).

Reece
House Almanac · hello@housealmanac.co.uk

If this isn't for you, reply "no thanks" and I won't email again.`,
  };
}

// ---------- finding agencies ----------
export async function findProspects(env, area) {
  const known = (await env.DB.prepare(`SELECT domain FROM prospects WHERE domain IS NOT NULL`).all()).results.map(r => r.domain);
  const { text } = await claude(env, {
    model: MODELS.research, maxTokens: 8000, tools: [webSearchTool(20)], cache: true,
    system: 'You research UK estate agents for business-to-business email outreach. Only report facts you found in search results. Never guess or construct an email address.',
    messages: [{ role: 'user', content: `Find up to 20 independent or small-chain residential sales estate agents with a branch in ${area}, UK.
For each one find, from their own website or its search snippets:
- the general office email address they publish (info@, sales@, the branch address, etc.; avoid a named person's address if a general one exists)
- evidence that the business is a limited company or LLP (e.g. "Ltd"/"Limited"/"LLP" with a company number in the website footer or terms, or its Companies House listing)
Skip national corporate chains and their branches (e.g. Purplebricks, Connells, Your Move, Reeds Rains, Countrywide brands, haart, Foxtons, Savills, Knight Frank), lettings-only agents, and any agency where you can't find BOTH a published email and limited-company evidence.
Skip these websites, we already know them: ${known.slice(-300).join(', ') || 'none'}.

JSON only: {"agents": [{"agency": "the short trading name customers know, without branch, location or legal suffix (e.g. \"Julian Wadden\", not \"Julian Wadden & Co Limited (Didsbury)\")", "company": "registered name incl. Ltd/Limited/LLP", "company_no": "", "email": "", "website": "https://...", "office": {"line1": "street address of their branch in this area", "line2": "", "city": "", "postcode": ""}, "evidence": "where you found the email and the company status"}]}` }],
  });
  let list = [];
  try { list = (await parseJson(env, text)).agents || []; } catch (e) { list = []; }
  let added = 0, rejected = 0;
  for (const a of list) {
    a.agency = cleanAgency(a.agency);
    const email = String(a.email || '').trim().toLowerCase();
    const ok = /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/.test(email) && !FREE_MAIL.test(email) && !CHAINS.test(`${a.agency} ${a.company} ${email}`)
      && /\b(ltd|limited|llp)\b/i.test(a.company || '');
    if (!ok || known.includes(domainOf(email))) { rejected++; continue; }
    const v = await checkPublished(a.website, email);
    const address = v.ok ? email : (v.alt || email); // the general address their own site publishes wins over one it doesn't show
    const verified = v.ok || !!v.alt;
    const status = verified ? 'new' : 'unverified';
    const office = a.office && /[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}/i.test(a.office.postcode || '') && a.office.line1 ? a.office : null;
    const r = await env.DB.prepare(`INSERT INTO prospects (email, agency, company, area, status, domain, website, created_at, notes, office_json, verify_tries, verify_at, verify_note)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(email) DO NOTHING`)
      .bind(address, a.agency, `${a.company}${a.company_no ? ` (${a.company_no})` : ''}`, area, status, domainOf(email), a.website || null, now(), String(a.evidence || '').slice(0, 300), office ? JSON.stringify(office) : null, verified ? 0 : 1, now(), verified ? `published on ${v.page}` : v.reason).run();
    if (r.meta?.changes) { known.push(domainOf(email)); if (verified) added++; else rejected++; }
  }
  await logEvent(env, null, 'prospects_found', { area, found: list.length, added, rejected });
  return { area, found: list.length, added, rejected };
}

// "Julian Wadden (Didsbury)" -> "Julian Wadden"; "Smith & Co Estate Agents Ltd" -> "Smith & Co"
export function cleanAgency(name) {
  return String(name || '').replace(/\s*\(.*?\)\s*/g, ' ').replace(/\s*[-–|,].*$/, '')
    .replace(/\b(estate agents?|estate agency|ltd|limited|llp|sales (&|and) lettings)\b\.?/gi, '').replace(/\s{2,}/g, ' ').trim() || String(name || '').trim();
}

// Agencies found earlier whose address couldn't be confirmed: check their website again (free: no Claude use), up to 3 times, 3 days
// apart. Nobody is emailed until this passes: the legal form (Ltd/LLP) and the page the address was found on are kept on the record.
export async function recheckUnverified(env, limit = 20, { gapMs = 1000, retryMs } = {}) {
  const { results } = await env.DB.prepare(`SELECT email, company, website, domain FROM prospects WHERE status = 'unverified' AND coalesce(verify_tries, 0) < 3
    AND (verify_at IS NULL OR verify_at < ?) ORDER BY coalesce(verify_tries, 0), created_at DESC LIMIT ?`).bind(new Date(Date.now() - 3 * 86400e3).toISOString(), limit).all();
  const out = { checked: 0, verified: 0, swapped: 0, not_on_site: 0, unreachable: 0, no_legal_form: 0, unreachable_why: {} };
  const one = async (p) => {
    out.checked++;
    const mark = (note) => env.DB.prepare(`UPDATE prospects SET verify_tries = coalesce(verify_tries, 0) + 1, verify_at = ?, verify_note = ? WHERE email = ?`).bind(now(), note, p.email).run();
    if (!hasLegalForm(p)) { out.no_legal_form++; return mark('no Ltd/LLP on record'); }
    const v = await checkPublished(p.website, p.email, fetch, retryMs == null ? {} : { retryMs });
    if (v.ok) {
      const r = await env.DB.prepare(`UPDATE prospects SET status = 'new', verify_at = ?, verify_note = ? WHERE email = ? AND status = 'unverified'`).bind(now(), `published on ${v.page}`, p.email).run();
      if (r.meta?.changes) out.verified++;
      return;
    }
    if (v.alt) { // their site publishes another general office address: use that one
      const used = await env.DB.prepare(`SELECT 1 FROM prospects WHERE email = ? OR (domain = ? AND status NOT IN ('unverified', 'send_failed'))`).bind(v.alt, p.domain || domainOf(p.email)).first();
      if (used) { out.not_on_site++; return mark('agency already on the list'); }
      const r = await env.DB.prepare(`UPDATE OR IGNORE prospects SET email = ?, status = 'new', verify_at = ?, verify_note = ? WHERE email = ? AND status = 'unverified'`)
        .bind(v.alt, now(), `published on ${v.page} (general address, replaced the one first found)`, p.email).run();
      if (r.meta?.changes) { out.verified++; out.swapped++; }
      return;
    }
    out[v.reason]++;
    if (v.why) out.unreachable_why[v.why] = (out.unreachable_why[v.why] || 0) + 1;
    return mark(v.why ? `${v.reason}: ${v.why}` : v.reason);
  };
  for (let i = 0; i < results.length; i += 3) { // a few at a time, spread out (action #126)
    if (i && gapMs) await new Promise(r => setTimeout(r, gapMs));
    await Promise.all(results.slice(i, i + 3).map(p => one(p).catch(() => {})));
  }
  await logEvent(env, null, 'prospects_rechecked', out);
  return out;
}

// ---------- the daily run ----------
export async function perDay(env) {
  let first = await kvGet(env, 'outreach_first_day');
  if (!first) { first = today(); await kvSet(env, 'outreach_first_day', first); }
  const days = (Date.parse(today()) - Date.parse(first)) / 86400e3;
  const base = days < 7 ? Number(env.OUTREACH_WARMUP_PER_DAY || 10) : Number(env.OUTREACH_PER_DAY || 20);
  const override = await outreachPerDayOverride(env); // set by the growth/ops agents, 0-40
  const n = override == null ? base : days < 7 ? Math.min(override, base) : override; // never above the warm-up rate in week one (deliverability)
  // Reece (investor), 29 Dec 2026: "I think we need to do more emails". From the 4 Jan restart at least INVESTOR_FLOOR new agencies a
  // weekday; the team can go higher (to 60), not lower. Pausing still stops it (deliverability or credit).
  return today() >= INVESTOR_FLOOR_FROM ? Math.max(n, INVESTOR_FLOOR) : n;
}
export const INVESTOR_FLOOR = 30;
export const INVESTOR_FLOOR_FROM = '2027-01-04';

async function poolSize(env) {
  return (await env.DB.prepare(`SELECT count(*) n FROM prospects WHERE status = 'new'`).first()).n;
}

async function nextArea(env) {
  const i = Number(await kvGet(env, 'outreach_area_idx') || 0);
  await kvSet(env, 'outreach_area_idx', String(i + 1));
  return AREAS[i % AREAS.length];
}

// The batch for the day: confirmed addresses of limited companies and LLPs only (PECR). A record with no Ltd/LLP on it is put on hold.
export async function pickBatch(env, n) {
  if (!(n > 0)) return [];
  const { results } = await env.DB.prepare(`SELECT * FROM prospects WHERE status = 'new' ORDER BY created_at LIMIT ?`).bind(n + 20).all();
  const held = results.filter(p => !hasLegalForm(p));
  for (const p of held) await env.DB.prepare(`UPDATE prospects SET status = 'unverified', verify_note = 'no Ltd/LLP on record', verify_tries = 3 WHERE email = ?`).bind(p.email).run();
  if (held.length) await logEvent(env, null, 'outreach_held', { n: held.length, why: 'no limited company or LLP on record' });
  return results.filter(hasLegalForm).slice(0, n);
}

export async function sendFirstEmails(env, n) {
  const s = await samplesStatus(env);
  const results = await pickBatch(env, n);
  let sent = 0;
  for (const p of results) {
    const t = firstEmail(p, s.left > 0);
    try {
      await sendMail(env, { to: p.email, subject: t.subject, text: t.text, fromName: 'Reece Egan-Sheath | House Almanac', dedupeDays: 6, tag: 'first' });
      await env.DB.prepare(`UPDATE prospects SET status = 'emailed', last_contact = ?, followup_due = ? WHERE email = ?`).bind(now(), addDays(today(), 7), p.email).run();
      sent++;
    } catch (e) {
      await env.DB.prepare(`UPDATE prospects SET status = 'send_failed', notes = ? WHERE email = ?`).bind(String(e.message).slice(0, 200), p.email).run();
    }
  }
  return { sent, offerSample: s.left > 0 };
}

// One office-print order per prospect; the order workflow researches, renders, checks and then sends
// the first email with the print attached. Prospects without a known office address get the plain email.
export async function startPreview(env, p) {
  const office = JSON.parse(p.office_json || 'null');
  if (!office) {
    const t = firstEmail(p, false);
    await sendMail(env, { to: p.email, subject: t.subject, text: t.text, fromName: 'Reece Egan-Sheath | House Almanac', dedupeDays: 6, tag: 'first' });
    await env.DB.prepare(`UPDATE prospects SET status = 'emailed', last_contact = ?, followup_due = ? WHERE email = ?`).bind(now(), addDays(today(), 7), p.email).run();
    return { plain: p.email };
  }
  const { createOrder } = await import('./orders.js');
  const order = await createOrder(env, {
    source: 'agent-preview', email: p.email, name: p.agency, product: 'framed', amount_pence: 0,
    address: [office.line1, office.line2, office.city, office.postcode].filter(Boolean).join(', '),
    message: `${p.agency}, proudly part of the story of ${areaName(p)}.`, move_in: '', style: 'heritage',
    ship_json: JSON.stringify({ name: p.agency, line1: office.line1, line2: office.line2, city: office.city, postcode: office.postcode, agent_email: p.email, agent_domain: p.domain }),
    external_ref: 'preview-' + p.email,
  });
  await env.DB.prepare(`UPDATE prospects SET status = 'preview_pending', last_contact = ?, office_json = ? WHERE email = ?`)
    .bind(now(), JSON.stringify({ ...office, order_id: order.id }), p.email).run();
  return { preview: order.id };
}

// Called by the order workflow once the office print passed its checks (or failed them).
export async function sendPreviewEmail(env, order, street, proofBytes) {
  const p = await env.DB.prepare('SELECT * FROM prospects WHERE email = ?').bind(order.email).first();
  if (!p || ['opted_out', 'bounced'].includes(p.status)) return { skipped: true };
  const s = await samplesStatus(env);
  const office = JSON.parse(p.office_json || '{}');
  const variant = proofBytes ? pickVariant(p.email) : null; // email test (variants.js); the plain intro isn't part of it
  const t = proofBytes ? officePreviewEmail(p, street, s.left > 0, env, order, variant) : firstEmail(p, false);
  await sendMail(env, {
    to: p.email, subject: t.subject, text: t.text, fromName: 'Reece Egan-Sheath | House Almanac', dedupeDays: 6, orderId: order.id, tag: 'first', variant,
    inlineImage: proofBytes ? { bytes: proofBytes, filename: `${street.replace(/[^A-Za-z0-9]+/g, '-')}-House-Almanac.jpg`, url: order.proof_key ? `${env.PUBLIC_BASE}/f/${order.proof_key}` : null } : undefined,
  });
  await env.DB.prepare(`UPDATE prospects SET status = 'emailed', last_contact = ?, followup_due = ?, office_json = ?, variant = ? WHERE email = ?`)
    .bind(now(), addDays(today(), 7), JSON.stringify({ ...office, street: proofBytes ? street : undefined, variant: variant || undefined, first_subject: proofBytes ? t.subject : undefined }), variant, p.email).run();
  return { sent: true };
}

// At most FOLLOWUPS_PER_DAY a day in total (however many times this runs), longest waiting first, and one per agency ever:
// 'emailed' becomes 'followed_up', and the events log is checked as well.
export async function sendFollowUps(env) {
  const s = await samplesStatus(env);
  const sentToday = (await env.DB.prepare(`SELECT count(*) n FROM events WHERE kind = 'email_sent' AND at >= ? AND ${FOLLOW_SQL}`).bind(today()).first()).n || 0;
  const room = Math.max(0, FOLLOWUPS_PER_DAY - sentToday);
  const due = `status = 'emailed' AND followup_due IS NOT NULL AND followup_due <= ?`;
  const waiting = (await env.DB.prepare(`SELECT count(*) n FROM prospects WHERE ${due}`).bind(today()).first()).n || 0;
  if (!room) return { sent: 0, waiting, capped: true };
  const { results } = await env.DB.prepare(`SELECT * FROM prospects WHERE ${due} ORDER BY followup_due, last_contact LIMIT ?`).bind(today(), room).all();
  let sent = 0;
  for (const p of results) {
    const office = JSON.parse(p.office_json || '{}');
    const prev = office.order_id ? await env.DB.prepare('SELECT id, created_at FROM orders WHERE id = ?').bind(office.order_id).first() : null;
    const t = office.street ? officeFollowUpEmail(p, office.street, s.left > 0, env, prev, office.first_subject) : followUpEmail(p, s.left > 0 && office.offer === 'buyer_sample');
    try {
      const before = await env.DB.prepare(`SELECT 1 FROM events WHERE kind = 'email_sent' AND lower(json_extract(detail, '$.to')) = lower(?) AND ${FOLLOW_SQL} LIMIT 1`).bind(p.email).first();
      const r = before ? { skipped: 'already followed up' }
        : await sendMail(env, { to: p.email, subject: t.subject, text: t.text, fromName: 'Reece Egan-Sheath | House Almanac', dedupeDays: 6, tag: 'follow', variant: office.variant || null });
      await env.DB.prepare(`UPDATE prospects SET status = 'followed_up', last_contact = ?, followup_due = NULL WHERE email = ?`).bind(before ? p.last_contact : now(), p.email).run();
      if (!r?.skipped) sent++;
    } catch (e) { /* try again tomorrow */ }
  }
  return { sent, waiting: Math.max(0, waiting - results.length) };
}

export class OutreachWorkflow extends WorkflowEntrypoint {
  async run(event, step) {
    const env = this.env;
    const R = { retries: { limit: 2, delay: '1 minute', backoff: 'exponential' }, timeout: '15 minutes' };
    const target = await step.do('plan', async () => { await ensureSchema(env); return perDay(env); });
    // First up to 60 agencies already found but not confirmed (free), then new areas (about 15 searches each) until there are enough.
    const pool = { recheck: { checked: 0, verified: 0 }, areas: 0, found: 0, added: 0 };
    for (let i = 0; target > 0 && i < 3; i++) {
      const r = await step.do(`recheck ${i}`, R, () => recheckUnverified(env));
      pool.recheck.checked += r.checked; pool.recheck.verified += r.verified;
      if (!r.checked) break;
    }
    for (let i = 0; i < 4; i++) {
      const n = await step.do(`pool ${i}`, () => poolSize(env));
      if (n >= target) break;
      const f = await step.do(`find ${i}`, R, async () => findProspects(env, await nextArea(env)));
      pool.areas++; pool.found += f.found; pool.added += f.added;
    }
    const follow = await step.do('send follow-ups', () => sendFollowUps(env));
    const batch = await step.do('pick prospects', () => pickBatch(env, target));
    const started = [];
    for (let i = 0; i < batch.length; i++) {
      started.push(await step.do(`preview ${i}`, { retries: { limit: 1, delay: '1 minute' } }, () => startPreview(env, batch[i])));
      if (i < batch.length - 1) await step.sleep(`gap ${i}`, env.OUTREACH_GAP || '4 minutes');
    }
    await step.do('log', () => logEvent(env, null, 'outreach_day', { target, started: started.length, follow, pool }));
    return { target, started, follow };
  }
}

// The pool is filled every day, ahead of the sends (29 Dec 2026): the send run only searched new areas when the pool was short and at
// most 4 a day, and the re-check usually topped it up first, so on 21-22 Dec no new areas were searched at all. This searches up to
// POOL_AREAS_PER_DAY areas a day (also on weekends and during a hold) until the confirmed pool covers POOL_DAYS days of sending.
//
// 31 Dec 2026 (MD action #126): no new agencies had been found since 17 Dec. Why: the send run only searched new areas when the
// confirmed pool was short of the day's target, and from 18 to 22 Dec the free re-checks of unverified agencies (11-22 a day)
// covered the target of 15, so it searched 0 areas; pool_topup (29 Dec) then skipped every day because of the investor hold, which
// still stands (nothing runs before 4 Jan). So the pool stood at 4 ready for a 30-a-day restart. Now every run starts with the free
// re-check of unverified agencies; agencies left 'unreachable' after three tries under the old bot user-agent get one more try with
// the browser one (once, KV verify_retry_ua_1); and the first run after the hold (4 Jan, 07:00-09:00 UTC, before the 10:00 sends)
// searches RESTART_AREAS areas instead of POOL_AREAS_PER_DAY.
export const POOL_AREAS_PER_DAY = 6, RESTART_AREAS = 10, POOL_DAYS = 2;
export async function runPoolTopUp(env, step) {
  if (onHold()) return { skipped: 'paused until 4 Jan (investor)' };
  const restart = !(await step.do('restart?', async () => { const v = await kvGet(env, 'pool_restart_done'); if (!v) await kvSet(env, 'pool_restart_done', now()); return v; }));
  const want = POOL_DAYS * Math.max(INVESTOR_FLOOR, await perDay(env));
  const out = { want, restart, recheck: { checked: 0, verified: 0, unreachable: 0, not_on_site: 0, unreachable_why: {} }, areas: 0, found: 0, added: 0, pool: 0 };
  out.retry_reset = await step.do('unreachable retry', async () => {
    if (await kvGet(env, 'verify_retry_ua_1')) return 0;
    const r = await env.DB.prepare(`UPDATE prospects SET verify_tries = 2 WHERE status = 'unverified' AND coalesce(verify_tries, 0) >= 3 AND verify_note LIKE 'unreachable%'`).run();
    await kvSet(env, 'verify_retry_ua_1', now());
    return r.meta?.changes || 0;
  });
  for (let i = 0; i < 4; i++) {
    const r = await step.do(`recheck ${i}`, { retries: { limit: 1, delay: '1 minute' }, timeout: '15 minutes' }, () => recheckUnverified(env));
    for (const k of ['checked', 'verified', 'unreachable', 'not_on_site']) out.recheck[k] += r[k] || 0;
    for (const [k, n] of Object.entries(r.unreachable_why || {})) out.recheck.unreachable_why[k] = (out.recheck.unreachable_why[k] || 0) + n;
    if (!r.checked) break;
  }
  for (let i = 0; i < (restart ? RESTART_AREAS : POOL_AREAS_PER_DAY); i++) {
    out.pool = await step.do(`pool ${i}`, () => poolSize(env));
    if (out.pool >= want) break;
    const f = await step.do(`find ${i}`, { retries: { limit: 1, delay: '1 minute' }, timeout: '15 minutes' }, async () => findProspects(env, await nextArea(env)));
    out.areas++; out.found += f.found; out.added += f.added;
  }
  out.pool = await step.do('pool end', () => poolSize(env));
  await step.do('log', () => logEvent(env, null, 'pool_topup', out));
  return out;
}

// Called by the cron: weekdays at 10:00 UK time, once a day.
export async function startDailyOutreach(env, d = new Date()) {
  const day = d.getUTCDay();
  if (day === 0 || day === 6) return { skipped: 'weekend' };
  // The team's Christmas hold ends on the 4 Jan restart (Reece, 29 Dec: more emails). Lifted once; a later pause by the team stands.
  if (d.toISOString().slice(0, 10) >= INVESTOR_FLOOR_FROM && !(await kvGet(env, 'christmas_hold_lifted'))) {
    await kvSet(env, 'christmas_hold_lifted', now());
    if ((await kvGet(env, 'agent_outreach_paused')) === 'true') { await kvSet(env, 'agent_outreach_paused', 'false'); await logEvent(env, null, 'outreach_resumed', { why: 'Christmas hold ended (investor: more emails)' }); }
  }
  if (await outreachPaused(env)) {
    // Paused only because the Claude credit is nearly used up (9 Dec: no emails for two days)? Follow-ups cost no credit
    // (they're templates), so keep sending those; new agencies wait for the top-up.
    const manual = onHold() || env.OUTREACH_PAUSED === 'true' || (await kvGet(env, 'agent_outreach_paused')) === 'true';
    if (manual || !(await creditReserveHit(env))) return { skipped: 'paused' };
    const done = await kvGet(env, 'followups_only_' + d.toISOString().slice(0, 10));
    if (done) return { skipped: 'follow-ups already sent today' };
    await kvSet(env, 'followups_only_' + d.toISOString().slice(0, 10), '1');
    const follow = await sendFollowUps(env);
    await logEvent(env, null, 'outreach_day', { target: 0, started: 0, follow, credit_paused: true });
    return { followUpsOnly: follow };
  }
  const id = `outreach-${d.toISOString().slice(0, 10)}`;
  try {
    await env.OUTREACH_FLOW.create({ id });
    return { started: id };
  } catch (e) {
    return { skipped: 'already ran today' };
  }
}

// A weekday with no first emails is raised the same day (17:00 UTC), with the reason, as an alert for Operations; Sales sees it in its
// numbers. 8-10 Dec went by unnoticed: outreach was paused by the Claude credit reserve and nothing said so.
export async function zeroSendAlert(env, d = new Date()) {
  const day = d.toISOString().slice(0, 10);
  if (d.getUTCDay() % 6 === 0 || d.getUTCHours() < 17 || (await kvGet(env, 'zero_send_checked')) === day) return null;
  await kvSet(env, 'zero_send_checked', day);
  const n = (await env.DB.prepare(`SELECT count(*) n FROM events WHERE kind = 'email_sent' AND at >= ? AND ${FIRST_SQL}`).bind(day).first()).n || 0;
  if (n) return { first_emails: n };
  const run = await env.DB.prepare(`SELECT detail FROM events WHERE kind = 'outreach_day' AND at >= ? ORDER BY id DESC LIMIT 1`).bind(day).first();
  const why = await creditReserveHit(env) ? 'the Claude credit reserve is holding new agencies back'
    : await outreachPaused(env) ? 'outreach is paused'
    : (await perDay(env)) === 0 ? 'the daily volume is set to 0'
    : !run ? 'the daily run has not finished or did not start'
    : (await poolSize(env)) === 0 ? 'no confirmed agencies left to email' : 'the run finished but no first email was logged (check the office previews)';
  await logEvent(env, null, 'outreach_zero_day', { day, why });
  await env.DB.prepare(`INSERT INTO company_alerts (at, kind, from_email, subject, body, status) VALUES (?, 'system', ?, ?, ?, 'open')`)
    .bind(now(), BRAND.from, `No first emails to agencies on ${day}`, `No first email went to an agency today. Reason: ${why}. Last run: ${run?.detail || 'none today'}`).run();
  return { first_emails: 0, why };
}

// One-off (10 Nov 2026): office prints emailed before the attachment fix arrived as empty files.
// Resend each one, with the print shown in the email body. dry=true lists them without sending.
export async function resendPreviews(env, { dry = true, before } = {}) {
  const cutoff = before || new Date().toISOString();
  const s = await samplesStatus(env);
  const { results } = await env.DB.prepare(`SELECT p.email, p.agency, p.status, p.office_json, o.id AS order_id, o.proof_key FROM prospects p
    JOIN orders o ON o.external_ref = 'preview-' || p.email WHERE o.source = 'agent-preview' AND o.proof_key IS NOT NULL
    AND p.status NOT IN ('opted_out', 'bounced')`).all();
  const out = [];
  for (const r of results) {
    const office = JSON.parse(r.office_json || '{}');
    if (!office.street) continue; // that agency got the plain intro email (no picture)
    const first = await env.DB.prepare(`SELECT at FROM events WHERE kind = 'email_sent' AND lower(json_extract(detail, '$.to')) = lower(?)
      AND json_extract(detail, '$.subject') LIKE 'The history of %' AND at < ? ORDER BY at LIMIT 1`).bind(r.email, cutoff).first();
    if (!first) continue;
    out.push({ agency: r.agency, street: office.street, order: r.order_id, status: r.status, first_sent: first.at });
    if (dry) continue;
    const bytes = await env.FILES.get(r.proof_key, 'arrayBuffer');
    if (!bytes) continue;
    const when = first.at.slice(0, 10) === new Date().toISOString().slice(0, 10) ? 'this morning' : 'yesterday';
    await sendMail(env, {
      to: r.email, subject: `Re: The history of ${office.street}, for ${r.agency}`, fromName: 'Reece Egan-Sheath | House Almanac', dedupeDays: 30, orderId: r.order_id,
      text: `Hi ${r.agency} team,

Apologies: the picture of ${office.street} didn't come through on my email ${when}. Here it is, the history of your office's street as a House Almanac print.

${s.left > 0 ? `If you'd like it framed for the branch, just reply "yes" and I'll send it to you framed, free of charge.` : `If you'd like it framed for the branch, it's £75 delivered. Just reply "yes".`}

Best wishes,
Reece Egan-Sheath
House Almanac · hello@housealmanac.co.uk · housealmanac.co.uk

If this isn't for you, reply "no thanks" and I won't email again.`,
      inlineImage: { bytes: new Uint8Array(bytes), filename: `${office.street.replace(/[^A-Za-z0-9]+/g, '-')}-House-Almanac.jpg`, url: `${env.PUBLIC_BASE}/f/${r.proof_key}` },
    });
    await logEvent(env, r.order_id, 'preview_resent', { agency: r.agency });
  }
  return { count: out.length, dry, items: out };
}
