// Minimal Anthropic Messages API client.
import { kvGet, kvSet, extractJson } from './util.js';

// Rough cost tracking so we can warn before prepaid credit runs out (the API has no balance endpoint).
// Prices are estimates per million tokens; web search is $10 per 1,000 searches.
const PRICE = { 'claude-sonnet-5-5': [3, 15], 'claude-haiku-5-5': [1, 5] };
export const PROMO_ENDS = '2026-11-24'; // free credit covers usage until then
// Reece turned on auto-reload in the Console on 11 Dec 2026, so the credit no longer runs out: the reserve pause and the
// low-credit warning are off. The org monthly spend limit ($200) is the cap. Set to false if he turns auto-reload off. Settings: $60 added when the balance falls to $10.
export const AUTO_RELOAD = true;
export const PREPAID_USD = 174;         // $20 bought 9 Nov + free $100 (21 Nov, to 24 Dec) + about $60 bought 11 Dec (Reece: £50; counted low in case of fees), less ~$6 the estimate undercounts

// meter 'camp' (the training camp, 14 Dec 2026): Reece pays for it separately, so it is counted apart from House Almanac's
// claude_usd_m (camp_usd_m / camp_usd_d) but still in the credit estimate. Both count towards the one org monthly limit.
async function trackUsage(env, model, u = {}, meter) {
  try {
    const [pin, pout] = PRICE[model] || [3, 15];
    const usd = ((u.input_tokens || 0) + (u.cache_creation_input_tokens || 0)) * pin / 1e6 + (u.cache_read_input_tokens || 0) * pin * 0.1 / 1e6
      + (u.output_tokens || 0) * pout / 1e6 + (u.server_tool_use?.web_search_requests || 0) * 0.01;
    const key = new Date().toISOString().slice(0, 10) >= PROMO_ENDS ? 'claude_usd_paid' : 'claude_usd_promo';
    const prev = Number(await kvGet(env, key) || 0);
    await kvSet(env, key, String(prev + usd));
    const day = new Date().toISOString().slice(0, 10);
    const keys = meter === 'camp' ? [`camp_usd_m_${day.slice(0, 7)}`, `camp_usd_d_${day}`] : [`claude_usd_m_${day.slice(0, 7)}`]; // per calendar month (FD watches House Almanac's)
    for (const mk of keys) await kvSet(env, mk, String(Number(await kvGet(env, mk) || 0) + usd));
  } catch (e) { /* never block on tracking */ }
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
export async function claude(env, { model = MODELS.research, system, messages, maxTokens = 4000, tools, toolChoice, temperature, thinking, effort, meter, _continues = 0, _emptyRetry = 0 }) {
  if (!env.ANTHROPIC_API_KEY) throw new Error('ANTHROPIC_API_KEY is not set');
  const body = { model, max_tokens: maxTokens, messages };
  if (thinking) body.thinking = thinking;
  if (effort) body.output_config = { effort };
  if (system) body.system = system;
  if (tools) body.tools = tools;
  if (toolChoice) body.tool_choice = toolChoice;
  if (temperature !== undefined) body.temperature = temperature;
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
          model, system, maxTokens, tools, toolChoice, temperature, thinking, effort, meter, _emptyRetry,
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
          return await claude(env, { model, system, messages, maxTokens, tools, toolChoice, temperature, thinking: noThink, effort: 'medium', meter, _emptyRetry: 1 });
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
