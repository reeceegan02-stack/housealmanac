// Shared helpers: database schema, event log, ids, escaping.

export const BRAND = {
  name: 'House Almanac',
  from: 'hello@housealmanac.co.uk',
  site: 'https://housealmanac.co.uk',
  owner: 'Reece Egan-Sheath',
};

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS orders (
    id TEXT PRIMARY KEY,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    source TEXT NOT NULL,
    external_ref TEXT UNIQUE,
    email TEXT,
    name TEXT,
    product TEXT,
    amount_pence INTEGER,
    address TEXT,
    message TEXT,
    move_in TEXT,
    style TEXT,
    ship_json TEXT,
    status TEXT NOT NULL,
    revision INTEGER DEFAULT 0,
    change_notes TEXT,
    data_json TEXT,
    file_key TEXT,
    proof_key TEXT,
    prodigi_id TEXT,
    tracking TEXT,
    notes TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    at TEXT NOT NULL,
    order_id TEXT,
    kind TEXT NOT NULL,
    detail TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS prospects (
    email TEXT PRIMARY KEY,
    agency TEXT,
    company TEXT,
    area TEXT,
    status TEXT,
    last_contact TEXT,
    followup_due TEXT,
    samples_used INTEGER DEFAULT 0,
    notes TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT)`,
  `CREATE TABLE IF NOT EXISTS ledger (line INTEGER PRIMARY KEY, date TEXT, type TEXT, supplier TEXT, description TEXT, amount_gbp REAL, notes TEXT)`,
  `CREATE TABLE IF NOT EXISTS etsy_listing_stats (day TEXT, listing_id TEXT, title TEXT, views INTEGER, favourites INTEGER, price REAL, PRIMARY KEY (day, listing_id))`,
  `CREATE TABLE IF NOT EXISTS page_views (day TEXT, path TEXT, n INTEGER, PRIMARY KEY (day, path))`,
  // Clicks on buy buttons (14 Dec 2026, action #4): page and target only, cookieless like page_views. target is stripe-<link>, order, order-digital, gift…
  `CREATE TABLE IF NOT EXISTS site_clicks (day TEXT, page TEXT, target TEXT, n INTEGER, PRIMARY KEY (day, page, target))`,
  `CREATE TABLE IF NOT EXISTS ad_conversions (session_id TEXT PRIMARY KEY, gclid TEXT, at TEXT, value_pence INTEGER, kind TEXT, uploaded_at TEXT, upload_error TEXT)`,
  // The company team (13 Dec 2026, company.js): actions the MD assigns, and alerts/customer escalations the team handles instead of Reece.
  `CREATE TABLE IF NOT EXISTS company_actions (id INTEGER PRIMARY KEY AUTOINCREMENT, created_at TEXT, owner TEXT, title TEXT, detail TEXT, due TEXT, status TEXT, updated_at TEXT, result TEXT, created_by TEXT)`,
  `CREATE TABLE IF NOT EXISTS company_alerts (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT, kind TEXT, from_email TEXT, subject TEXT, body TEXT, order_id TEXT, suggestion TEXT, status TEXT, handled_at TEXT, handled_by TEXT, reply TEXT)`,
  // Reece writing to the MD/FD (13 Dec 2026: replies to investor emails, or any email from his Gmail): answered by the MD with the FD.
  `CREATE TABLE IF NOT EXISTS investor_messages (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT, from_email TEXT, subject TEXT, body TEXT, message_id TEXT, verified INTEGER, status TEXT, tries INTEGER DEFAULT 0, replied_at TEXT, reply TEXT, channel TEXT)`,
  // The agent training camp (14 Dec 2026, camp.js): candidates, lessons and marks.
  `CREATE TABLE IF NOT EXISTS camp_students (id TEXT PRIMARY KEY, track TEXT, role TEXT, name TEXT, approach TEXT, status TEXT, created_at TEXT, updated_at TEXT, lessons INTEGER DEFAULT 0, avg_score REAL, last_score INTEGER, notebook TEXT)`,
  `CREATE TABLE IF NOT EXISTS camp_lessons (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT, track TEXT, role TEXT, kind TEXT, topic TEXT, sources_json TEXT, lesson TEXT, test_json TEXT, scenario TEXT, rubric TEXT, playbook_json TEXT, scores_json TEXT, cost_usd REAL)`,
  `CREATE TABLE IF NOT EXISTS camp_results (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT, lesson_id INTEGER, student_id TEXT, score INTEGER, test_score INTEGER, scenario_score INTEGER, feedback TEXT, answers_json TEXT, format TEXT, difficulty TEXT, weight REAL)`,
  `CREATE TABLE IF NOT EXISTS camp_jobs (id INTEGER PRIMARY KEY AUTOINCREMENT, created_at TEXT, updated_at TEXT, track TEXT, role TEXT, format TEXT, difficulty TEXT, kind TEXT, area TEXT, stage TEXT, batch_id TEXT, tries INTEGER DEFAULT 0, lesson_id INTEGER, data_json TEXT, error TEXT)`,
  `CREATE INDEX IF NOT EXISTS camp_jobs_stage ON camp_jobs (stage)`,
  `CREATE TABLE IF NOT EXISTS camp_interviews (id INTEGER PRIMARY KEY AUTOINCREMENT, student_id TEXT, created_at TEXT, status TEXT, reason TEXT, why TEXT, pack_json TEXT, transcript_json TEXT, decided_at TEXT, note TEXT)`,
];

// Additive changes to existing tables (each runs once; "duplicate column" errors are ignored).
const MIGRATIONS = [
  `ALTER TABLE camp_lessons ADD COLUMN format TEXT`,
  `ALTER TABLE camp_lessons ADD COLUMN difficulty TEXT`,
  `ALTER TABLE camp_lessons ADD COLUMN scenarios_json TEXT`,
  `ALTER TABLE camp_results ADD COLUMN format TEXT`,
  `ALTER TABLE camp_results ADD COLUMN difficulty TEXT`,
  `ALTER TABLE camp_results ADD COLUMN weight REAL`,
  // Five skill scores per mark, and the business each paper is set in (15 Dec 2026).
  `ALTER TABLE camp_results ADD COLUMN skills_json TEXT`,
  `ALTER TABLE camp_results ADD COLUMN setting TEXT`,
  `ALTER TABLE camp_lessons ADD COLUMN setting TEXT`,
  `ALTER TABLE camp_jobs ADD COLUMN setting TEXT`,
  // Re-tests of missed questions, Reece's ratings, team simulations, weekly swaps (15 Dec 2026).
  `CREATE TABLE IF NOT EXISTS camp_retests (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT, student_id TEXT, track TEXT, role TEXT, lesson_id INTEGER, question TEXT, model_answer TEXT, skill TEXT, due_at TEXT, done INTEGER DEFAULT 0)`,
  `CREATE INDEX IF NOT EXISTS camp_retests_student ON camp_retests (student_id, done)`,
  `CREATE TABLE IF NOT EXISTS camp_ratings (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT, result_id INTEGER, student_id TEXT, track TEXT, role TEXT, verdict TEXT, marker_score INTEGER, note TEXT)`,
  `CREATE TABLE IF NOT EXISTS camp_sims (id INTEGER PRIMARY KEY AUTOINCREMENT, created_at TEXT, updated_at TEXT, setting TEXT, team_json TEXT, state_json TEXT, month INTEGER DEFAULT 0, stage TEXT, batch_id TEXT, tries INTEGER DEFAULT 0, result_json TEXT, error TEXT)`,
  `ALTER TABLE camp_students ADD COLUMN retired_at TEXT`,
  `ALTER TABLE camp_students ADD COLUMN retired_note TEXT`,
  `ALTER TABLE investor_messages ADD COLUMN channel TEXT`,
  `ALTER TABLE prospects ADD COLUMN domain TEXT`,
  `ALTER TABLE prospects ADD COLUMN website TEXT`,
  `ALTER TABLE prospects ADD COLUMN created_at TEXT`,
  `ALTER TABLE prospects ADD COLUMN office_json TEXT`,
  `UPDATE prospects SET domain = lower(substr(email, instr(email, '@') + 1)) WHERE domain IS NULL`,
  `CREATE INDEX IF NOT EXISTS prospects_status ON prospects (status)`,
  // Agencies emailed before office previews (9 Nov 2026) were offered a free framed print for a buyer; keep that promise.
  `UPDATE prospects SET office_json = json_set(coalesce(office_json, '{}'), '$.offer', 'buyer_sample') WHERE last_contact IS NOT NULL AND last_contact < '2026-11-09T16:00:00Z' AND json_extract(coalesce(office_json, '{}'), '$.offer') IS NULL`,
  `CREATE INDEX IF NOT EXISTS prospects_domain ON prospects (domain)`,
  `CREATE TABLE IF NOT EXISTS outbox_queue (id TEXT PRIMARY KEY, created_at TEXT, to_email TEXT, outlet TEXT, kind TEXT, subject TEXT, text TEXT, source_url TEXT, status TEXT, sent_at TEXT)`,
  `CREATE INDEX IF NOT EXISTS outbox_queue_to ON outbox_queue (to_email)`,
  // Editions (classic, childhood, thenandnow, ourstory) and their extra order details (3 Dec 2026).
  `ALTER TABLE orders ADD COLUMN edition TEXT`,
  `ALTER TABLE orders ADD COLUMN extra_json TEXT`,
  // Checking the address on the agency's own website (17 Dec 2026, outreach.js recheckUnverified): tries, when, and where it was found.
  `ALTER TABLE prospects ADD COLUMN verify_tries INTEGER`,
  `ALTER TABLE prospects ADD COLUMN verify_at TEXT`,
  `ALTER TABLE prospects ADD COLUMN verify_note TEXT`,
  `ALTER TABLE prospects ADD COLUMN variant TEXT`, // email test version (variants.js), from 7 Dec 2026
  `CREATE TABLE IF NOT EXISTS vouchers (code TEXT PRIMARY KEY, created_at TEXT, session_id TEXT UNIQUE, product TEXT, amount_pence INTEGER, buyer_email TEXT, buyer_name TEXT, recipient TEXT, from_name TEXT, message TEXT, status TEXT, expires_at TEXT, emailed_at TEXT, pdf_key TEXT, redeemed_at TEXT, order_id TEXT)`,
];

let schemaReady = false;
export async function ensureSchema(env) {
  if (schemaReady) return;
  for (const s of SCHEMA) await env.DB.prepare(s).run();
  for (const m of MIGRATIONS) { try { await env.DB.prepare(m).run(); } catch (e) { /* already applied */ } }
  schemaReady = true;
}

export const now = () => new Date().toISOString();

export function newId(prefix = 'HA') {
  const a = new Uint8Array(4);
  crypto.getRandomValues(a);
  return prefix + '-' + [...a].map(b => b.toString(36).padStart(2, '0')).join('').slice(0, 6).toUpperCase();
}

export function randomKey(bytes = 16) {
  const a = new Uint8Array(bytes);
  crypto.getRandomValues(a);
  return [...a].map(b => b.toString(16).padStart(2, '0')).join('');
}

export async function logEvent(env, orderId, kind, detail) {
  try {
    await env.DB.prepare('INSERT INTO events (at, order_id, kind, detail) VALUES (?,?,?,?)')
      .bind(now(), orderId || null, kind, typeof detail === 'string' ? detail.slice(0, 4000) : JSON.stringify(detail).slice(0, 4000))
      .run();
  } catch (e) {
    console.error('logEvent failed', e);
  }
}

export async function getOrder(env, id) {
  return env.DB.prepare('SELECT * FROM orders WHERE id = ?').bind(id).first();
}

export async function updateOrder(env, id, fields) {
  const keys = Object.keys(fields);
  if (!keys.length) return;
  const sql = `UPDATE orders SET ${keys.map(k => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`;
  await env.DB.prepare(sql).bind(...keys.map(k => fields[k]), now(), id).run();
}

export const esc = (s) => String(s ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export const CODE_VERSION = '2026-12-17.outreach-cap';
export function json(data, status = 200) {
  return new Response(JSON.stringify(data, null, 2), { status, headers: { 'content-type': 'application/json', 'x-ha-version': CODE_VERSION } });
}

export function base64ToBytes(b64) {
  const s = atob(String(b64).replace(/\s+/g, ''));
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

export function bytesToBase64(bytes) {
  let s = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) s += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  return btoa(s);
}

export async function kvGet(env, k) {
  const r = await env.DB.prepare('SELECT v FROM kv WHERE k = ?').bind(k).first();
  return r ? r.v : null;
}
export async function kvSet(env, k, v) {
  await env.DB.prepare('INSERT INTO kv (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v').bind(k, v).run();
}

// Pull the first JSON object out of a model reply (handles ```json fences).
export function extractJson(text) {
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const body = fence ? fence[1] : text;
  const start = body.indexOf('{');
  const end = body.lastIndexOf('}');
  if (start < 0 || end < 0) throw new Error('No JSON in model reply');
  const raw = body.slice(start, end + 1);
  try { return JSON.parse(raw); } catch (e) {
    return JSON.parse(escapeControlCharsInStrings(raw));
  }
}

// Models sometimes put raw line breaks or tabs inside JSON strings; escape them.
function escapeControlCharsInStrings(s) {
  let out = '', inStr = false, esc = false;
  for (const ch of s) {
    if (inStr) {
      if (esc) { out += ch; esc = false; continue; }
      if (ch === '\\') { out += ch; esc = true; continue; }
      if (ch === '"') { inStr = false; out += ch; continue; }
      const c = ch.charCodeAt(0);
      if (c < 0x20) { out += ch === '\n' ? '\\n' : ch === '\t' ? '\\t' : ch === '\r' ? '' : ' '; continue; }
      out += ch;
    } else {
      if (ch === '"') inStr = true;
      out += ch;
    }
  }
  return out;
}

export function fileUrl(env, key) {
  return `${env.PUBLIC_BASE}/f/${key}`;
}
