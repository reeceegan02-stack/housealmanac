// Settings the agents may change at runtime (bounded), on top of the wrangler.jsonc vars.
import { kvGet } from './util.js';

// Reece (investor), 29 Dec 2026: "everything should be paused until the 4th Jan". No agency email of any kind before HOLD_UNTIL.
export const HOLD_UNTIL = '2027-01-04';
export const onHold = (d = new Date()) => d.toISOString().slice(0, 10) < HOLD_UNTIL;
export async function outreachPaused(env) {
  return onHold() || env.OUTREACH_PAUSED === 'true' || (await kvGet(env, 'agent_outreach_paused')) === 'true' || await creditReserveHit(env);
}

// Keep the last few dollars of prepaid Claude credit for customer orders: outreach and pitches stop first.
// (After a top-up, raise PREPAID_USD in claude.js.)
export async function creditReserveHit(env) {
  const { PROMO_ENDS, PREPAID_USD, AUTO_RELOAD } = await import('./claude.js');
  if (AUTO_RELOAD) return false;
  if (new Date().toISOString().slice(0, 10) < PROMO_ENDS) return false;
  return Number(await kvGet(env, 'claude_usd_paid') || 0) >= PREPAID_USD - 6;
}
export async function outreachPerDayOverride(env) {
  const v = await kvGet(env, 'agent_outreach_per_day');
  return v ? Math.max(0, Math.min(60, Number(v))) : null; // 60 = company.js OUTREACH_MAX_PER_DAY (13 Dec); the FD's budget plan sets the working cap
}
