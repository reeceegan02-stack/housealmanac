// Street research and copywriting with the Claude API (web search enabled).
import { claude, MODELS, webSearchTool, parseJson } from './claude.js';
import { extractJson } from './util.js';

const SCHEMA = `{
  "title": "house number + street, e.g. \\"78 Bentgate Street\\" (or house name, or street name if no number). Max 26 characters.",
  "subtitle": "short italic line under the title, max 48 chars. Use 'formerly <old name>' if the street was renamed, or '<area> · home of <first names>' if the customer's message names them, else '<area> · <town>'.",
  "header_right": "'<area> · <town> · <postcode district>', max 40 chars",
  "hero_note": "one line about the historic map, max 110 chars, e.g. 'The street as the Ordnance Survey drew it at 25 inches to the mile, around 1900.'",
  "hero_caption": "max 220 chars. Start with '<Street> is highlighted.' then name 1-2 things visible on the c.1900 map near the street that your sources confirm (mills, chapels, railway, fields).",
  "story": ["paragraph 1", "paragraph 2", "paragraph 3"],
  "today_caption": "max 160 chars, starts with 'The same streets today.'",
  "timeline": [{"year": "1882", "text": "max 46 chars", "key": false}],
  "message_label": "'<Street> · Home since <move-in year>' or '<Street> · <town>' if no year, max 40 chars",
  "sources": "semicolon-separated list of the named sources you used (publication or site names), max 320 chars",
  "confidence": "high | medium | low",
  "notes": "anything uncertain or worth a human check, else empty"
}`;

const SYSTEM = `You research and write the text for House Almanac, a personalised A3 print about the history of a customer's home and street in England or Wales.

Rules:
- Use web search. Every factual claim must come from a source you found: council or heritage pages, Historic England, British History Online, Grace's Guide, local history societies, newspapers, Wikipedia. Never invent dates, names or numbers. If you can't confirm something, leave it out.
- Focus on the street and its immediate neighbourhood: what stood there before, who built it and when, what people worked at, how it changed, what survives today.
- If the home or street is modern, tell the story of the land before it was built on.
- Privacy: don't name private individuals who lived at the address or on the street (unless they are publicly notable historic figures). Never mention the customer's purchase price.
- British English. Warm, specific and factual; no clichés ("nestled", "rich tapestry", "hidden gem"), no exclamation marks.
- story: exactly 3 paragraphs, 150 to 190 words in total, each paragraph 40 to 75 words.
- timeline: 6 to 8 items in ascending year order. The last one or two items are about this home and have "key": true (for example the year the street or house was built, and "<names> make it home" in the move-in year if given). Use the move-in year only as given by the customer.
- Inside JSON string values never use double quotation marks; use single quotes ('like this') instead.
- Finish all your searching first, then output ONLY one JSON object matching the schema as your final message, no commentary.`;

export async function researchStreet(env, ctx) {
  const salesSummary = summariseSales(ctx.sales);
  const prompt = `Research this home and write the print text.

Address: ${ctx.address}
Street: ${ctx.street || 'unknown'}
House number/name: ${ctx.houseNumber || ctx.houseName || 'not given'}
Area: ${ctx.suburb || ''}; Town: ${ctx.town || ''}; Local authority: ${ctx.district || ''}; County/region: ${ctx.county || ctx.region || ''}
Postcode district: ${ctx.outcode || ''}
Coordinates: ${ctx.lat.toFixed(5)}, ${ctx.lon.toFixed(5)}
Historic map on the print: Ordnance Survey 25-inch, surveyed/revised roughly 1890-1914 (National Library of Scotland).
Customer's move-in year: ${ctx.moveIn || 'not given'}
Customer's message (for context only, it is printed separately): ${ctx.message || 'none'}
Land Registry sales on the street (other houses): ${salesSummary}
${ctx.purpose === 'childhood' ? `
This print is a gift about the home where someone grew up, not a home they have just moved into.
Who grew up here: ${ctx.names || 'not given'}. Years the family lived here: ${ctx.fromYear || 'not given'} to ${ctx.toYear || 'not given'}.
Write about the street and neighbourhood as before, and if the years are given, make one story paragraph about what the area was like in those years (schools, shops, works, parks or events your sources confirm). Never invent anything about the family.
Timeline: the last one or two key items are about this family, using only what the customer gave, e.g. 'The <surname or names> family home' in the first year and 'Still the place called home' or the leaving year. If no years are given, end with a key item about the street today.
Subtitle: 'Where <names> grew up' if names are given (max 48 chars), else '<area> · <town>'. message_label: '<Street> · ${ctx.fromYear && ctx.toYear ? `${ctx.fromYear}–${ctx.toYear}` : ctx.fromYear ? `Home from ${ctx.fromYear}` : '<town>'}'.
` : ''}${ctx.purpose === 'office' ? `
This print is for an estate agency's own office at this address (${ctx.agency || 'the agency'}), not a family home. Write about the street, the building and the neighbourhood. There is no move-in year: make the final key timeline item about the street or area today. Subtitle: '<area> · <town>'. message_label: '<Street> · <town>'.
` : ''}
Schema:
${SCHEMA}`;
  const base = {
    model: MODELS.research,
    system: SYSTEM,
    maxTokens: 6000,
    cache: true, // the long system prompt is the same for every order and office preview (4 minutes apart): cached
    tools: [webSearchTool(ctx.searches || 10)],
    messages: [{ role: 'user', content: prompt }],
  };
  const { text, data } = await claude(env, base);
  try {
    return validate(await parseJson(env, text));
  } catch (e) {
    // The reply had no usable JSON (e.g. it stopped after searching): ask for the JSON in the same conversation.
    const { text: again } = await claude(env, {
      ...base, toolChoice: { type: 'none' },
      messages: [...base.messages, { role: 'assistant', content: data.content }, { role: 'user', content: 'Now reply with only the final JSON object matching the schema, using what you found. Nothing else.' }],
    });
    try {
      return validate(await parseJson(env, again));
    } catch (e2) {
      throw new Error(`Research gave no usable JSON (stop: ${data.stop_reason}; blocks: ${(data.content || []).map(c => c.type[0]).join('')}): ${String(text).slice(0, 160)} || retry: ${String(again).slice(0, 160)}`);
    }
  }
}

export async function reviseContent(env, prev, request, ctx) {
  const prompt = `Here is the current text for a customer's House Almanac print (JSON), followed by the customer's change request.
Apply the requested changes. Keep everything else the same. Facts you add must be either stated by the customer about their own home/family or confirmed by web search. Keep the same length limits.

Current JSON:
${JSON.stringify(prev, null, 2)}

Address: ${ctx.address}
Customer's change request:
"""${request}"""

Return ONLY the full updated JSON object, plus a field "change_summary" (one sentence describing what you changed) and "message" (the customer's personal message for the print, updated only if they asked to change it, else repeat it exactly: ${JSON.stringify(ctx.message || '')}).`;
  const { text } = await claude(env, {
    model: MODELS.research,
    system: SYSTEM,
    maxTokens: 6000,
    tools: [webSearchTool(4)],
    messages: [{ role: 'user', content: prompt }],
  });
  return validate(await parseJson(env, text));
}

function validate(d) {
  const need = ['title', 'subtitle', 'header_right', 'hero_caption', 'story', 'today_caption', 'timeline', 'message_label', 'sources'];
  for (const k of need) if (!d[k]) throw new Error('Research JSON missing ' + k);
  if (!Array.isArray(d.story) || d.story.length < 2) throw new Error('story must be paragraphs');
  d.story = d.story.slice(0, 3);
  d.timeline = (d.timeline || []).filter(t => t && t.year && t.text).slice(0, 8);
  if (d.timeline.length < 4) throw new Error('timeline too short');
  return d;
}

export function summariseSales(sales) {
  if (!sales || !sales.length) return 'none recorded';
  const first = sales[0].year | 0, last = sales[sales.length - 1].year | 0;
  return `${sales.length} sales from ${first} to ${last}`;
}


// ---------- Then & Now edition: captions only (two big maps do the talking) ----------
const THEN_NOW_SCHEMA = `{
  "title": "house number + street, e.g. \\"78 Bentgate Street\\" (or house name, or the street name if no number). Max 26 characters.",
  "subtitle": "max 60 chars: '<area> · <town>, then and now' or 'Home of <first names>' if the customer's message names them",
  "header_right": "'<area> · <town> · <postcode district>', max 40 chars",
  "hero_caption": "max 230 chars. Start with '<Street> is highlighted.' then name 1-3 things on or near the street around 1900 that your sources confirm (mills, chapels, railway, fields, works).",
  "today_caption": "max 230 chars. Start with 'The same streets today.' then say what has gone, what was built and what survives, only from your sources.",
  "message_label": "'<Street> · <town>', max 40 chars",
  "sources": "semicolon-separated list of the named sources you used, max 240 chars",
  "confidence": "high | medium | low",
  "notes": "anything uncertain, else empty"
}`;

export async function researchThenNow(env, ctx) {
  const prompt = `Write the captions for a "Then & Now" House Almanac print: one street shown twice at the same scale, on the Ordnance Survey 25-inch map of around 1900 and on today's map.

Address: ${ctx.address}
Street: ${ctx.street || 'unknown'}; House number/name: ${ctx.houseNumber || ctx.houseName || 'not given'}
Area: ${ctx.suburb || ''}; Town: ${ctx.town || ''}; Local authority: ${ctx.district || ''}; County/region: ${ctx.county || ctx.region || ''}
Postcode district: ${ctx.outcode || ''}
Coordinates: ${ctx.lat.toFixed(5)}, ${ctx.lon.toFixed(5)}
Customer's message (for context only, it is printed separately): ${ctx.message || 'none'}

Use a few web searches to find what stood on and around this street about 1900 and what changed. If you cannot confirm anything specific, keep the captions general and true (for example that the street is highlighted on both maps) rather than guessing.

Schema:
${THEN_NOW_SCHEMA}`;
  return editionJson(env, prompt, ctx.searches || 3, (d) => {
    for (const k of ['title', 'subtitle', 'header_right', 'hero_caption', 'today_caption', 'message_label']) if (!d[k]) throw new Error('Then & Now JSON missing ' + k);
    d.sources = d.sources || '';
    return d;
  });
}

// ---------- Our Story edition: three places ----------
const TRIO_SCHEMA = `{
  "title": "the names as given, e.g. \\"Sam & Alex\\" (max 26 characters; shorten to first names if needed)",
  "subtitle": "max 60 chars, e.g. 'Three places that made us' or one that fits the occasion the customer gave (wedding, anniversary)",
  "header_right": "max 40 chars, e.g. 'Est. 2014' from the earliest year given, or the three towns joined by ' · '",
  "places": [{"name": "the place as people know it, e.g. 'The Marble Arch, Rochdale Road' or '14 Anita Street, Ancoats' (max 60 chars)",
              "caption": "max 210 chars: what stood on this exact spot or street around 1900 and one thing about it since, only from your sources. If nothing can be confirmed, describe what the old map shows in general terms without inventing facts."}],
  "message_label": "max 40 chars, e.g. 'Sam & Alex · 2014 to always'",
  "sources": "semicolon-separated list of the named sources you used, max 240 chars",
  "confidence": "high | medium | low",
  "notes": "anything uncertain, else empty"
}`;

export async function researchTrio(env, ctx) {
  const prompt = `Write the text for an "Our Story" House Almanac print: three places that matter to a couple or family, each shown on the Ordnance Survey map of around 1900 with a circle on the spot.

Names for the title: ${ctx.names || 'not given (use "Our Story")'}
Customer's message (for context only, it is printed separately): ${ctx.message || 'none'}

The places, in order (keep this order and return exactly ${ctx.places.length} items in "places"):
${ctx.places.map((p, i) => `${i + 1}. ${p.label || 'Place ' + (i + 1)}${p.year ? ` (${p.year})` : ''}: ${p.address} — located at ${p.geo.street || ''}, ${p.geo.suburb || ''}, ${p.geo.town || ''} (${p.geo.lat.toFixed(5)}, ${p.geo.lon.toFixed(5)})`).join('\n')}

Use web search (about two searches per place) for what stood at each spot around 1900. Never invent anything about the couple: their labels and years are printed exactly as they gave them.

Schema:
${TRIO_SCHEMA}`;
  return editionJson(env, prompt, ctx.searches || 6, (d) => {
    for (const k of ['title', 'subtitle', 'places']) if (!d[k]) throw new Error('Our Story JSON missing ' + k);
    if (!Array.isArray(d.places) || d.places.length < ctx.places.length) throw new Error('Our Story JSON has too few places');
    d.places = d.places.slice(0, ctx.places.length).map((p) => ({ name: String(p.name || '').slice(0, 80), caption: String(p.caption || '').slice(0, 260) }));
    d.header_right = d.header_right || ''; d.message_label = d.message_label || ''; d.sources = d.sources || '';
    return d;
  });
}

async function editionJson(env, prompt, searches, check) {
  const base = { model: MODELS.research, system: SYSTEM_EDITIONS, maxTokens: 3000, cache: true, tools: [webSearchTool(searches)], messages: [{ role: 'user', content: prompt }] };
  const { text, data } = await claude(env, base);
  try { return check(await parseJson(env, text)); } catch (e) {
    const { text: again } = await claude(env, { ...base, toolChoice: { type: 'none' },
      messages: [...base.messages, { role: 'assistant', content: data.content }, { role: 'user', content: 'Now reply with only the final JSON object matching the schema, using what you found. Nothing else.' }] });
    return check(await parseJson(env, again));
  }
}

const SYSTEM_EDITIONS = `You research and write the short text for House Almanac, personalised A3 map prints of places in England and Wales.

Rules:
- Every factual claim must come from a source you found with web search (council or heritage pages, Historic England, British History Online, Grace's Guide, local history societies, newspapers, Wikipedia). Never invent dates, names or numbers; if you can't confirm something, leave it out.
- Privacy: don't name private individuals who lived at an address. Never mention prices.
- British English. Warm, specific and factual; no clichés, no exclamation marks.
- Respect every length limit in the schema.
- Inside JSON string values never use double quotation marks; use single quotes instead.
- Finish all your searching first, then output ONLY one JSON object matching the schema as your final message.`;

// Change request on a Then & Now or Our Story print: same JSON shape back, plus change_summary and message.
export async function reviseEdition(env, prev, request, ctx) {
  const prompt = `Here is the current text for a customer's House Almanac print (JSON), followed by the customer's change request.
Apply the requested changes and keep everything else the same, including every key and the number and order of any "places". Facts you add must be stated by the customer about themselves or confirmed by web search. Keep the same length limits as the current text.

Current JSON:
${JSON.stringify(prev, null, 2)}

Customer's change request:
"""${request}"""

Return ONLY the full updated JSON object, plus "change_summary" (one sentence) and "message" (the customer's personal message for the print, updated only if they asked to change it, else repeat it exactly: ${JSON.stringify(ctx.message || '')}).`;
  const { text } = await claude(env, { model: MODELS.research, system: SYSTEM_EDITIONS, maxTokens: 3000, tools: [webSearchTool(3)], messages: [{ role: 'user', content: prompt }] });
  const d = await parseJson(env, text);
  if (!d.title) throw new Error('Revised JSON missing title');
  if (prev.places && (!Array.isArray(d.places) || d.places.length !== prev.places.length)) d.places = prev.places;
  return d;
}
