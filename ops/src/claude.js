// Minimal Anthropic Messages API client.
import { kvGet, kvSet, extractJson } from './util.js';

// Rough cost tracking so we can warn before prepaid credit runs out (the API has no balance endpoint).
// Prices are estimates per million tokens; web search is $10 per 1,000 searches.
// Corrected 14 Dec 2026 from the pricing page (was $3/$15 and $1/$5, so spend was overestimated): Sonnet 5.5 $2/$10, Haiku 5.5 $0.10/$0.50.
const PRICE = { 'claude-sonnet-5-5': [2, 10], 'claude-haiku-5-5': [0.1, 0.5] };
const CACHE_READ = { 'claude-sonnet-5-5': 0.05 }; // cache hits: 0.05x on Sonnet 5.5, 0.1x elsewhere
export const PROMO_ENDS = '2026-11-24'; // free credit covers usage until then
// Reece turned on auto-reload in the Console on 11 Dec 2026, so the credit no longer runs out: the reserve pause and the
// low-credit warning are off. The org monthly spend limit ($200) is the cap. Set to false if he turns auto-reload off. Settings: $60 added when the balance falls to $10.
export const AUTO_RELOAD = true;
export const PREPAID_USD = 174;         // $20 bought 9 Nov + free $100 (21 Nov, to 24 Dec) + about $60 bought 11 Dec (Reece: £50; counted low in case of fees), less ~$6 the estimate undercounts

// meter 'camp' (the training camp, 14 Dec 2026): Reece pays for it separately, so it is counted apart from House Almanac's
// claude_usd_m (camp_usd_m / camp_usd_d) but still in the credit estimate. Both count towards the one org monthly limit.
// factor: 0.5 for the Batch API (tokens only; web searches are $10 per 1,000 either way). Cache writes 1.25x (5 min) or 2x (1 hour).
export function usdOf(model, u = {}, factor = 1) {
  const [pin, pout] = PRICE[model] || [2, 10];
  const w1h = u.cache_creation?.ephemeral_1h_input_tokens || 0;
  const w5m = Math.max(0, (u.cache_creation_input_tokens || 0) - w1h);
  const tokens = ((u.input_tokens || 0) * pin + w5m * pin * 1.25 + w1h * pin * 2 + (u.cache_read_input_tokens || 0) * pin * (CACHE_READ[model] || 0.1) + (u.output_tokens || 0) * pout) / 1e6;
  return tokens * factor + (u.server_tool_use?.web_search_requests || 0) * 0.01;
}
export async function trackUsage(env, model, u = {}, meter, factor = 1) {
  try {
    const usd = usdOf(model, u, factor);
    const key = new Date().toISOString().slice(0, 10) >= PROMO_ENDS ? 'claude_usd_paid' : 'claude_usd_promo';
    const prev = Number(await kvGet(env, key) || 0);
    await kvSet(env, key, String(prev + usd));
    const day = new Date().toISOString().slice(0, 10);
    const keys = meter === 'camp' ? [`camp_usd_m_${day.slice(0, 7)}`, `camp_usd_d_${day}`] : [`claude_usd_m_${day.slice(0, 7)}`]; // per calendar month (FD watches House Almanac's)
    for (const mk of keys) await kvSet(env, mk, String(Number(await kvGet(env, mk) || 0) + usd));
    return usd;
  } catch (e) { return 0; /* never block on tracking */ }
}

const API = 'https://api.anthropic.com/v1/messages';

export const MODELS = {
  research: 'claude-sonnet-5-5',
  fast: 'claude-haiku-5-5',
};

// Thinking (13 Dec 2026): Sonnet 5.5 and Haiku 5.5 think by default, and thinking tokens count towards max_tokens, so a long
// piece of writing could spend the whole budget thinking and return no text (the investor plan and the nightly review did).
// thinking: optional {type: 'between_tools'} (Sonnet 5.5: no up-front thinking) or {type: 'adaptive'}; effort: optional output_config.effort.
// If a reply comes back empty because it hit max_tokens, it is retried once with up-front thinking off and medium effort.
// cache: true (5-minute) or '1h' — prompt caching (14 Dec 2026, to cut credit use): the system prompt (and the tools before it) and the
// conversation so far are cached, so a repeated prompt or a multi-turn loop re-reads them at a fraction of the price.
export function withCache(body, cache) {
  if (!cache) return body;
  const cc = cache === '1h' ? { type: 'ephemeral', ttl: '1h' } : { type: 'ephemeral' };
  const out = { ...body };
  if (typeof out.system === 'string' && out.system) out.system = [{ type: 'text', text: out.system, cache_control: cc }];
  const last = out.messages?.[out.messages.length - 1];
  if (last && cache !== '1h') {
    const content = typeof last.content === 'string' ? [{ type: 'text', text: last.content }] : [...last.content];
    const i = content.length - 1;
    if (i >= 0 && ['text', 'tool_result', 'image', 'document'].includes(content[i].type)) content[i] = { ...content[i], cache_control: cc };
    out.messages = [...out.messages.slice(0, -1), { ...last, content }];
  }
  return out;
}

export async function claude(env, { model = MODELS.research, system, messages, maxTokens = 4000, tools, toolChoice, temperature, thinking, effort, meter, cache, _continues = 0, _emptyRetry = 0 }) {
  if (!env.ANTHROPIC_API_KEY) throw new Error('ANTHROPIC_API_KEY is not set');
  const body = { model, max_tokens: maxTokens, messages };
  if (thinking) body.thinking = thinking;
  if (effort) body.output_config = { effort };
  if (system) body.system = system;
  if (tools) body.tools = tools;
  if (toolChoice) body.tool_choice = toolChoice;
  if (temperature !== undefined) body.temperature = temperature;
  Object.assign(body, withCache({ system: body.system, messages: body.messages }, cache));
  let lastErr;
  for (let attempt = 0; attempt < 6; attempt++) {
    const r = await fetch(API, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': env.ANTHROPIC_API_KEY,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify(body),
    });
    if (r.ok) {
      const data = await r.json();
      await trackUsage(env, model, data.usage, meter);
      // Long web-search turns can pause; continue them (up to 3 times) and merge the parts, so the
      // answer (which may span the pause) is complete.
      if (data.stop_reason === 'pause_turn' && _continues < 3) {
        const cont = await claude(env, {
          model, system, maxTokens, tools, toolChoice, temperature, thinking, effort, meter, cache, _emptyRetry,
          messages: [...messages, { role: 'assistant', content: data.content }],
          _continues: _continues + 1,
        });
        const merged = { ...cont.data, content: [...(data.content || []), ...(cont.data.content || [])] };
        return { text: textOf(merged.content), data: merged };
      }
      const text = textOf(data.content || []);
      const usedTool = (data.content || []).some(c => c.type === 'tool_use');
      if (data.stop_reason === 'max_tokens' && !text.trim() && !usedTool && !_emptyRetry) {
        const noThink = model === MODELS.research ? { type: 'between_tools' } : { type: 'disabled' };
        try {
          return await claude(env, { model, system, messages, maxTokens, tools, toolChoice, temperature, thinking: noThink, effort: 'medium', meter, cache, _emptyRetry: 1 });
        } catch (e) {
          return { text, data }; // the retry failed: give back what we had, as before
        }
      }
      return { text, data };
    }
    lastErr = `${r.status} ${await r.text()}`;
    // 7 Dec 2026: the model rejected a forced tool call (tool_choice type "tool") with a 400, so every proof check failed
    // with "vision check unavailable" and strict orders (digital files, Etsy, office previews) were held. Fall back to
    // letting the model choose (the prompts ask it to use the tool, and callers still parse JSON from text if it doesn't).
    if (r.status === 400 && body.tool_choice && body.tool_choice.type !== 'auto' && /tool_choice/i.test(lastErr)) {
      body.tool_choice = { type: 'auto' };
      toolChoice = body.tool_choice; // pause_turn continuations reuse it
      continue;
    }
    // A cache setting the API refuses: send the request without caching.
    if (r.status === 400 && cache && /cache_control|ttl/i.test(lastErr)) {
      if (Array.isArray(body.system)) body.system = body.system.map(b => b.text).join('\n');
      body.messages = messages;
      cache = null;
      continue;
    }
    // A model that doesn't accept these thinking/effort settings: send the request without them.
    if (r.status === 400 && (body.thinking || body.output_config) && /thinking|effort|output_config/i.test(lastErr)) {
      delete body.thinking; delete body.output_config;
      continue;
    }
    if (r.status === 429 || r.status >= 500) {
      // Respect the rate-limit reset; outreach can run several research jobs close together.
      const wait = Math.min(60, Number(r.headers.get('retry-after')) || 15 * (attempt + 1));
      await new Promise(res => setTimeout(res, wait * 1000));
      continue;
    }
    break;
  }
  throw new Error('Claude API error: ' + lastErr);
}

export const webSearchTool = (maxUses = 8) => ({
  type: 'web_search_20250305',
  name: 'web_search',
  max_uses: maxUses,
  user_location: { type: 'approximate', country: 'GB' },
});

// Parse a model's JSON reply; if it's malformed (e.g. a stray double quote), have a fast model repair it.
export async function parseJson(env, text, meter) {
  try { return extractJson(text); } catch (e) {
    const { text: fixed } = await claude(env, {
      model: MODELS.fast, maxTokens: 6000, meter,
      messages: [{ role: 'user', content: `This should be one JSON object but it is not valid JSON (${e.message}). Fix only the syntax (escape or replace stray double quotes inside strings, add missing commas). Don't change any wording. Return only the JSON.\n\n${text}` }],
    });
    return extractJson(fixed);
  }
}

// With web search the answer is split into citation blocks: use the text after the last search, joined
// without separators so JSON strings aren't broken; if the JSON came before a final search, use all text.
function textOf(content) {
  let lastTool = -1;
  content.forEach((c, i) => { if (c.type !== 'text') lastTool = i; });
  const after = content.slice(lastTool + 1).filter(c => c.type === 'text').map(c => c.text).join('');
  return after.includes('{') ? after : content.filter(c => c.type === 'text').map(c => c.text).join('');
}

// ---------- Message Batches (half price; most finish within the hour). Used by the training camp. ----------
const BATCH_API = 'https://api.anthropic.com/v1/messages/batches';
const bHead = (env) => ({ 'content-type': 'application/json', 'x-api-key': env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' });
export async function batchCreate(env, requests) {
  const r = await fetch(BATCH_API, { method: 'POST', headers: bHead(env), body: JSON.stringify({ requests }) });
  if (!r.ok) throw new Error(`Batch create failed: ${r.status} ${(await r.text()).slice(0, 300)}`);
  return r.json();
}
export async function batchGet(env, id) {
  const r = await fetch(`${BATCH_API}/${id}`, { headers: bHead(env) });
  if (!r.ok) throw new Error(`Batch ${id}: ${r.status} ${(await r.text()).slice(0, 200)}`);
  return r.json();
}
export async function batchResults(env, url) {
  const r = await fetch(url, { headers: bHead(env) });
  if (!r.ok) throw new Error(`Batch results: ${r.status}`);
  return (await r.text()).split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
}
