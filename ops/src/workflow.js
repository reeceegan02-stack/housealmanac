// Durable order pipeline: locate -> research -> render -> check -> email proof.
import { WorkflowEntrypoint } from 'cloudflare:workers';
import { NonRetryableError } from 'cloudflare:workflows';
import { ensureSchema, getOrder, updateOrder, logEvent, randomKey, bytesToBase64, extractJson, BRAND, kvGet } from './util.js';
import { geocode, streetGeometry, pickNlsLayer, streetSales, nlsCandidates, coverageProblem } from './geo.js';
import { researchStreet, reviseContent, researchThenNow, researchTrio, reviseEdition } from './research.js';
import { composeHtml, heroFrame, streetInFrame, HERO_BOX } from './compose.js';
import { composeThenNow, composeTrio, thenNowFrame, THEN_NOW_BOX } from './compose-editions.js';
import { todayTiles, renderPrint } from './render.js';
import { BLANK_RETRY_AT, BLANK_BLOCK_AT } from './mapcheck.js';
import { sendMail, proofEmail, jpegAttachment, digitalEmail } from './mail.js';
import { editionKey, isDigital, EDITIONS, productLabel } from './products.js';
import { claude, MODELS } from './claude.js';
import { createPrintOrder } from './prodigi.js';
import { sendPreviewEmail } from './outreach.js';

const R = (limit, delay = '30 seconds') => ({ retries: { limit, delay, backoff: 'exponential' } });

export class OrderWorkflow extends WorkflowEntrypoint {
  async run(event, step) {
    const env = this.env;
    const { orderId, mode = 'new' } = event.payload;

    const order = await step.do('load order', async () => {
      await ensureSchema(env);
      const o = await getOrder(env, orderId);
      if (!o) throw new NonRetryableError('Order not found ' + orderId);
      await updateOrder(env, orderId, { status: mode === 'new' ? 'researching' : 'revising' });
      return o;
    });
    const rev = order.revision || 0;
    const edition = editionKey(order);
    let extra = {};
    try { extra = JSON.parse(order.extra_json || '{}') || {}; } catch { extra = {}; }
    if (edition === 'ourstory') return this.runTrio(step, order, extra, mode, rev);

    // Addresses we can't make a print for (not covered, or can't be found) stop here with a clear note,
    // instead of retrying for hours and then reporting a vague "stuck" order.
    const located = await step.do('geocode', R(4), async () => {
      const problem = coverageProblem(order.address);
      if (problem) return { problem };
      try { const geo = await geocode(order.address); const late = coverageProblem(order.address, geo); return late ? { problem: late } : { geo }; }
      catch (e) { if (/Could not locate address/.test(e.message)) return { problem: 'Address not found: it needs a house number or name and a postcode' }; throw e; }
    });
    if (located.problem) {
      await step.do('address problem', async () => {
        if (order.source === 'agent-preview') {
          await updateOrder(env, order.id, { status: 'cancelled', notes: located.problem });
          await sendPreviewEmail(env, order, null, null);
          return;
        }
        await updateOrder(env, order.id, { status: 'needs_attention', notes: located.problem });
        await logEvent(env, order.id, 'address_problem', { problem: located.problem });
        await sendMail(env, { to: BRAND.from, orderId: order.id, bcc: false, subject: `ACTION NEEDED: we can't make order ${order.id} as it stands`, text: addressProblemText(order, located.problem) });
      });
      return { status: 'needs_attention', problem: located.problem };
    }
    const geo = located.geo;
    const lines = await step.do('street geometry', R(3), () => streetGeometry(geo.lat, geo.lon, geo.street, geo.town));
    const nls = await step.do('historic map layer', R(2), () => pickNlsLayer(geo));
    const sales = edition === 'thenandnow' ? [] : await step.do('land registry sales', R(2), async () => {
      try { return await streetSales(geo); } catch (e) { return []; }
    });

    let data;
    if (mode === 'rerender' && order.data_json) {
      // Same content, new artwork (e.g. the agent's logo or review QR code was added).
      data = JSON.parse(order.data_json);
    } else if (mode === 'revise' && order.data_json) {
      data = await step.do(`revise v${rev}`, { ...R(2, '1 minute'), timeout: '15 minutes' }, () =>
        (edition === 'thenandnow' ? reviseEdition : reviseContent)(env, JSON.parse(order.data_json), order.change_notes || '', { address: order.address, message: order.message }));
    } else if (order.data_json) {
      // A previous attempt already researched this order (e.g. it failed later, at rendering): reuse it.
      data = JSON.parse(order.data_json);
    } else {
      data = await step.do('research', { ...R(2, '1 minute'), timeout: '20 minutes' }, async () => {
        const office = order.source === 'agent-preview' ? { purpose: 'office', agency: order.name, searches: 4 }
          : edition === 'childhood' ? { purpose: 'childhood', names: extra.names, fromYear: extra.from_year, toYear: extra.to_year } : {};
        const d = edition === 'thenandnow'
          ? await researchThenNow(env, { ...geo, address: order.address, message: order.message, searches: EDITIONS.thenandnow.research })
          : await researchStreet(env, { ...geo, address: order.address, moveIn: order.move_in, message: order.message, sales, ...office });
        await updateOrder(env, order.id, { data_json: JSON.stringify(d) });
        return d;
      });
    }
    const message = (mode === 'revise' && typeof data.message === 'string') ? data.message : order.message;
    if (mode === 'rerender') await step.do('mark rerender', () => updateOrder(env, order.id, { status: 'revising' }));

    const rendered = await step.do(`render v${rev}`, { ...R(2, '1 minute'), timeout: '15 minutes' }, async () => {
      const today = edition === 'thenandnow' ? await todayTiles(geo, lines, THEN_NOW_BOX, thenNowFrame(geo, lines)) : await todayTiles(geo, lines);
      const agent = await agentInfo(env, order);
      const build = (histLayer) => edition === 'thenandnow'
        ? composeThenNow({ data, geo, lines, histLayer, histAlts: nlsCandidates(geo), todayTiles: today, style: order.style, message })
        : composeHtml({ data, geo, lines, histLayer, histAlts: nlsCandidates(geo), todayTiles: today, sales, style: order.style, message, agent });
      let html = build(nls.layer);
      let r = await renderPrint(env, html);
      // Blank historic map (action #80): the 25-inch tiles can load as empty paper. Re-render once with the
      // six-inch map only (full coverage); keep whichever has less blank map. Still too blank -> checkProof holds it.
      let blankRetry = null;
      if (nls.layer && r.blank?.max != null && r.blank.max > BLANK_RETRY_AT) {
        try {
          const html2 = build(null);
          const r2 = await renderPrint(env, html2);
          const better = r2.blank?.max != null && r2.blank.max < r.blank.max - 0.05;
          blankRetry = { first: r.blank.max, six_inch_only: r2.blank?.max ?? null, used: better ? 'six_inch_only' : 'first' };
          if (better) { r = r2; html = html2; }
        } catch (e) { blankRetry = { first: r.blank.max, error: String(e.message || e).slice(0, 200) }; }
      }
      const box = edition === 'thenandnow' ? THEN_NOW_BOX : HERO_BOX;
      const frameCheck = streetInFrame({ ...(edition === 'thenandnow' ? thenNowFrame(geo, lines) : heroFrame(geo, lines)), boxW: box.w, boxH: box.h }, geo, lines);
      const fileKey = `print-${order.id}-v${rev}-${randomKey(10)}.jpg`;
      const proofKey = `proof-${order.id}-v${rev}-${randomKey(10)}.jpg`;
      await env.FILES.put(fileKey, r.full, { metadata: { type: 'image/jpeg' } });
      await env.FILES.put(proofKey, r.proof, { metadata: { type: 'image/jpeg' } });
      await env.FILES.put(`html-${order.id}-v${rev}`, html.replace(/data:image\/png;base64,[A-Za-z0-9+/=]+/g, ''), { metadata: { type: 'text/html' } });
      return { fileKey, proofKey, fit: r.fit, images: r.images, osmFailed: today.failed, osmCount: today.count, fullBytes: r.full.length,
        blank: r.blank ? { ...r.blank, retry: blankRetry } : null, frame: frameCheck };
    });

    return this.finish(step, { order, data, message, rendered, rev, edition, layer: nls.layer, street: geo.street || data.title });
  }

  // Shared ending for every edition: automatic check, then deliver (digital), print (Etsy), or email the proof.
  async finish(step, { order, data, message, rendered, rev, edition, layer, street }) {
    const env = this.env;
    const qa = await step.do(`check v${rev}`, R(2), async () => {
      const proof = await env.FILES.get(rendered.proofKey, 'arrayBuffer');
      return checkProof(env, new Uint8Array(proof), data, message, rendered, (['agent-preview', 'etsy'].includes(order.source) && rev === 0) || isDigital(order), edition);
    });
    await logEvent(env, order.id, 'qa', { qa, edition, rendered: { ...rendered, fileKey: undefined, proofKey: undefined }, layer });

    if (!qa.ok && order.source === 'agent-preview' && rev === 0) {
      // Outreach preview that didn't pass: send the plain introduction instead, no alert needed.
      await step.do('preview failed, plain email', async () => {
        await updateOrder(env, order.id, { status: 'cancelled', notes: 'Preview QA: ' + qa.blocking.join('; ') });
        await sendPreviewEmail(env, order, null, null);
      });
      return { status: 'preview_plain', qa };
    }
    if (!qa.ok) {
      await step.do(`flag v${rev}`, async () => {
        await updateOrder(env, order.id, { status: 'needs_attention', data_json: JSON.stringify(data), file_key: rendered.fileKey, proof_key: rendered.proofKey, notes: 'QA: ' + qa.blocking.join('; ') });
        await sendMail(env, {
          to: BRAND.from, orderId: order.id, bcc: false,
          subject: `ACTION NEEDED: proof check failed for ${order.id}`,
          text: `The automatic check found problems with the proof for ${order.id} (${order.address}):\n\n- ${qa.blocking.join('\n- ')}\n\nProof: ${env.PUBLIC_BASE}/f/${rendered.proofKey}\nThe customer has not been sent anything yet.`,
        });
      });
      return { status: 'needs_attention', qa };
    }

    if (order.source === 'test' && !order.email) {
      // Product check order from the dashboard: the artwork is the result; nobody is emailed and nothing is printed.
      await step.do(`test done v${rev}`, () => updateOrder(env, order.id, { status: 'proof_sent', data_json: JSON.stringify(data), message, file_key: rendered.fileKey, proof_key: rendered.proofKey, notes: 'Check order: passed the automatic check' }));
      return { status: 'test_done', qa };
    }

    if (isDigital(order)) {
      // Digital file: no print to approve, so it is delivered straight after the automatic check. Changes are free:
      // a reply asking for one re-runs this with mode 'revise' and sends the new file.
      await step.do(`deliver digital v${rev}`, R(3, '1 minute'), async () => {
        const fileLink = `${env.PUBLIC_BASE}/f/${rendered.fileKey}?dl=House-Almanac-${order.id}.jpg`;
        await updateOrder(env, order.id, { data_json: JSON.stringify(data), message, file_key: rendered.fileKey, proof_key: rendered.proofKey, status: order.email ? 'file_sent' : 'digital_ready' });
        if (order.email) {
          const t = digitalEmail(order, data, rev, fileLink);
          await sendMail(env, { to: order.email, subject: t.subject, text: t.text, orderId: order.id });
        }
        if (order.source === 'etsy') {
          // Etsy has no API for adding the file to a made-to-order digital order: it is uploaded in Shop Manager.
          await sendMail(env, { to: BRAND.from, orderId: order.id, bcc: false, subject: `ACTION NEEDED (1 minute): add the file to Etsy order ${order.id}`,
            text: `The digital print for Etsy order ${order.id} (${order.address}) is ready and has passed the automatic check.\n\nFile: ${fileLink}\n\nEtsy only lets a made-to-order digital file be added from Shop Manager: Orders, open this order, "Upload files", add the file, then complete the order. ${order.email ? 'The buyer has also been emailed the file.' : 'The buyer has NOT been emailed (Etsy did not share an email address), so they are waiting on this step.'}\n\nOr tell Claude "upload the Etsy digital files" and it will do it in Chrome.` });
        }
        await logEvent(env, order.id, 'digital_delivered', { emailed: !!order.email, source: order.source });
      });
      return { status: 'file_sent', qa };
    }

    if (order.source === 'etsy' && rev === 0) {
      // The Etsy listing doesn't offer a proof (it says we check every detail), so print straight after the automatic check.
      await step.do('print etsy order', R(3, '2 minutes'), async () => {
        await updateOrder(env, order.id, { data_json: JSON.stringify(data), message, file_key: rendered.fileKey, proof_key: rendered.proofKey, status: 'approved' });
        const po = await createPrintOrder(env, { ...order, revision: rev }, `${env.PUBLIC_BASE}/f/${rendered.fileKey}`);
        await updateOrder(env, order.id, { status: 'printing', prodigi_id: po.id });
        await logEvent(env, order.id, 'prodigi_order', { id: po.id, auto: 'etsy' });
      });
      return { status: 'printing', qa };
    }

    if (order.source === 'agent-preview' && rev === 0) {
      await step.do('email office preview', async () => {
        const proof = new Uint8Array(await env.FILES.get(rendered.proofKey, 'arrayBuffer'));
        await updateOrder(env, order.id, { status: 'proof_sent', data_json: JSON.stringify(data), message, file_key: rendered.fileKey, proof_key: rendered.proofKey });
        await sendPreviewEmail(env, { ...order, proof_key: rendered.proofKey }, street, proof);
      });
      return { status: 'preview_sent', qa };
    }

    await step.do(`email proof v${rev}`, async () => {
      const proof = new Uint8Array(await env.FILES.get(rendered.proofKey, 'arrayBuffer'));
      const t = proofEmail(order, data, rev);
      const to = order.source.startsWith('agent-') ? (JSON.parse(order.ship_json || '{}').agent_email || order.email) : order.email;
      await sendMail(env, { to, subject: t.subject, text: t.text, orderId: order.id,
        inlineImage: { bytes: proof, filename: `House-Almanac-proof-${order.id}.jpg`, url: `${env.PUBLIC_BASE}/f/${rendered.proofKey}` } });
      await updateOrder(env, order.id, {
        status: 'proof_sent', data_json: JSON.stringify(data), message,
        file_key: rendered.fileKey, proof_key: rendered.proofKey,
      });
    });
    return { status: 'proof_sent', qa };
  }

  // Our Story: up to three places, each on its c.1900 map. No street outline, sales or today map.
  async runTrio(step, order, extra, mode, rev) {
    const env = this.env;
    const wanted = (Array.isArray(extra.places) ? extra.places : []).filter(p => p && p.address).slice(0, 3);
    const located = await step.do('geocode places', R(4), async () => {
      if (!wanted.length) return { problem: 'No places were given for this Our Story print' };
      const out = [];
      for (const p of wanted) {
        const early = coverageProblem(p.address);
        if (early) return { problem: `${p.label || 'One place'} (${p.address}): ${early}` };
        try {
          const geo = await geocode(p.address);
          const late = coverageProblem(p.address, geo);
          if (late) return { problem: `${p.label || 'One place'} (${p.address}): ${late}` };
          out.push({ ...p, geo });
        } catch (e) {
          if (/Could not locate address/.test(e.message)) return { problem: `${p.label || 'One place'} could not be found from "${p.address}": it needs a street or venue name and a town or postcode` };
          throw e;
        }
      }
      return { places: out };
    });
    if (located.problem) {
      await step.do('address problem', async () => {
        await updateOrder(env, order.id, { status: 'needs_attention', notes: located.problem });
        await logEvent(env, order.id, 'address_problem', { problem: located.problem });
        await sendMail(env, { to: BRAND.from, orderId: order.id, bcc: false, subject: `ACTION NEEDED: we can't make order ${order.id} as it stands`, text: addressProblemText({ ...order, address: wanted.map(p => p.address).join(' / ') }, located.problem) });
      });
      return { status: 'needs_attention', problem: located.problem };
    }
    const places = await step.do('historic map layers', R(2), async () => {
      const out = [];
      for (const p of located.places) out.push({ ...p, layer: (await pickNlsLayer(p.geo)).layer, alts: nlsCandidates(p.geo) });
      return out;
    });

    let data;
    if (mode === 'revise' && order.data_json) {
      data = await step.do(`revise v${rev}`, { ...R(2, '1 minute'), timeout: '15 minutes' }, () =>
        reviseEdition(env, JSON.parse(order.data_json), order.change_notes || '', { message: order.message }));
    } else if (order.data_json) {
      data = JSON.parse(order.data_json);
    } else {
      data = await step.do('research', { ...R(2, '1 minute'), timeout: '20 minutes' }, async () => {
        const d = await researchTrio(env, { names: extra.names, message: order.message, places, searches: EDITIONS.ourstory.research });
        await updateOrder(env, order.id, { data_json: JSON.stringify(d) });
        return d;
      });
    }
    const message = (mode === 'revise' && typeof data.message === 'string') ? data.message : order.message;

    const rendered = await step.do(`render v${rev}`, { ...R(2, '1 minute'), timeout: '10 minutes' }, async () => {
      const merged = places.map((p, i) => ({ ...p, name: data.places?.[i]?.name || p.address, caption: data.places?.[i]?.caption || '' }));
      const html = composeTrio({ data, places: merged, style: order.style, message });
      const r = await renderPrint(env, html);
      const fileKey = `print-${order.id}-v${rev}-${randomKey(10)}.jpg`;
      const proofKey = `proof-${order.id}-v${rev}-${randomKey(10)}.jpg`;
      await env.FILES.put(fileKey, r.full, { metadata: { type: 'image/jpeg' } });
      await env.FILES.put(proofKey, r.proof, { metadata: { type: 'image/jpeg' } });
      await env.FILES.put(`html-${order.id}-v${rev}`, html, { metadata: { type: 'text/html' } });
      return { fileKey, proofKey, fit: r.fit, images: r.images, osmFailed: 0, osmCount: 0, fullBytes: r.full.length, blank: r.blank || null };
    });
    return this.finish(step, { order, data, message, rendered, rev, edition: 'ourstory', layer: places.map(p => p.layer).join(','), street: data.title });
  }
}

// Vision check of the proof before it goes to the customer.
const PROOF_TOOL = {
  name: 'submit_check', description: 'Submit the result of checking the proof.',
  input_schema: { type: 'object', required: ['ok', 'blocking_issues', 'minor_issues'], properties: {
    ok: { type: 'boolean' },
    blocking_issues: { type: 'array', items: { type: 'string' }, description: 'real, visible problems that must be fixed before printing' },
    minor_issues: { type: 'array', items: { type: 'string' } },
  } },
};
export async function checkProof(env, proofBytes, data, message, rendered, strict = false, edition = 'classic') {
  const blocking = [];
  if (rendered.images.broken > Math.max(2, rendered.images.total * 0.05)) blocking.push(`${rendered.images.broken} of ${rendered.images.total} map tiles failed to load`);
  if (rendered.osmFailed > rendered.osmCount * 0.2) blocking.push(`today's map: ${rendered.osmFailed} of ${rendered.osmCount} tiles failed`);
  if (rendered.fit && rendered.fit.story < 0.8) blocking.push('story text had to shrink a lot to fit');
  // Pixel check of the historic map(s), measured at render time (render.js measureMaps; action #80).
  const bl = rendered.blank;
  if (bl && bl.maps) for (const [name, share] of Object.entries(bl.maps)) {
    if (typeof share === 'number' && share > (bl.block_at ?? BLANK_BLOCK_AT)) blocking.push(`historic map${name === 'hero' ? '' : ' (' + name + ')'} mostly blank: ${Math.round(share * 100)}% of it has no map detail (limit ${Math.round((bl.block_at ?? BLANK_BLOCK_AT) * 100)}%)`);
  }
  if (rendered.frame && rendered.frame.house === false) blocking.push('the home is outside the main map');
  if (rendered.frame && rendered.frame.street === 0) blocking.push('none of the street outline is inside the main map');
  // The vision reply occasionally had no JSON (about 7% of checks up to 23 Nov; still 2 in the week to 7 Dec), and
  // `strict` callers (agent office previews, Etsy orders printed without a customer proof, digital files) then held the
  // order. Since 7 Dec the answer comes back through a forced tool call, so it is always structured; free text is only a
  // fallback. Still tried twice; if it is unavailable, strict callers treat that as blocking.
  let review = null, lastErr = '';
  for (let attempt = 0; attempt < 2 && !review; attempt++) {
    try {
      const { text, data: reply } = await claude(env, {
        model: MODELS.research, maxTokens: 800, tools: [PROOF_TOOL], toolChoice: { type: 'tool', name: 'submit_check' },
        messages: [{ role: 'user', content: [
          { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: bytesToBase64(proofBytes) } },
          { type: 'text', text: `This is a low-resolution proof of a personalised A3 ${edition === 'ourstory' ? 'map print of three places' : edition === 'thenandnow' ? 'then-and-now map print' : 'house-history print'} (the diagonal "PROOF" mark is expected).
Check only for problems that would embarrass us if printed:
${edition === 'ourstory' ? `1. Are there ${(data.places || []).length} wide historic maps, each with visible streets or field boundaries (not blank, grey or missing) and a small circle marking a spot?
2. Does each map have a heading above it and a place name and caption beneath it (none empty)?`
  : edition === 'thenandnow' ? `1. Is the upper large map ("Then") a historic map with visible streets and buildings (not blank, grey or missing)?
2. Is the lower large map ("Now") a modern street map of the same area (not blank)?`
  : `1. Is the large top map a historic map with visible streets and buildings (not blank, grey or missing)?
2. Is the smaller "today" map showing a street map (not blank)?`}
3. Is any text cut off, overlapping other elements, or running outside its box?
4. Does the title read "${data.title}" and does the message box read: "${message}"?
5. Any obvious spelling mistakes in large text?
Submit your answer with the submit_check tool (if you cannot use it, reply with only a JSON object with ok, blocking_issues and minor_issues). ok=false only for real, visible problems.` },
        ] }],
      });
      const call = (reply?.content || []).find(c => c.type === 'tool_use' && c.name === 'submit_check');
      review = call?.input && typeof call.input === 'object' ? call.input : extractJson(text);
    } catch (e) { lastErr = e.message; }
  }
  const vision = !!review;
  if (!review) review = { blocking_issues: [], minor_issues: ['vision check unavailable: ' + lastErr] };
  if (!vision && strict) blocking.push('vision check unavailable: ' + lastErr);
  const list = x => Array.isArray(x) ? x.map(String) : x ? [String(x)] : [];
  blocking.push(...list(review.blocking_issues));
  return { ok: blocking.length === 0, blocking, minor: list(review.minor_issues), vision };
}

// Branding for estate-agent orders: their logo (if they've sent one) and a QR code to their reviews.
async function agentInfo(env, order) {
  if (order.source === 'agent-preview') return null; // the agency's own office print: no "with best wishes from" block
  const ship = JSON.parse(order.ship_json || '{}');
  let domain = ship.agent_domain || (order.source.startsWith('agent-') ? String(ship.agent_email || order.email || '').split('@')[1] : null);
  if (!domain && order.email) {
    const d = order.email.toLowerCase().split('@')[1];
    if (d && await env.DB.prepare('SELECT 1 FROM prospects WHERE domain = ?').bind(d).first()) domain = d;
  }
  if (!domain) return null;
  domain = domain.toLowerCase();
  const p = await env.DB.prepare('SELECT agency FROM prospects WHERE domain = ? LIMIT 1').bind(domain).first();
  const logo = await env.FILES.get('logo-' + domain, 'stream');
  if (logo) await logo.cancel();
  const reviewUrl = ship.review_url || await kvGet(env, 'review-' + domain);
  return { name: p?.agency || order.name, logoUrl: logo ? `${env.PUBLIC_BASE}/f/logo-${domain}` : null, reviewUrl: reviewUrl || null };
}

function addressProblemText(order, problem) {
  const ni = /Northern Ireland/.test(problem);
  const where = order.source === 'etsy' ? 'on Etsy (Shop Manager or the Etsy Seller app: Orders, then message the buyer)' : 'by replying to their order email';
  return `Order ${order.id} (${order.source}, ${order.product}, address given: ${order.address}) can't be made as it stands.

Reason: ${problem}.
Nothing has been printed or charged beyond the original payment.

What to do: message the buyer ${where}. Suggested message:

---
Hi ${String(order.name || '').split(' ')[0] || 'there'},

Thank you for your order, and I'm sorry to come back to you with a problem.
${ni ? `The historic Ordnance Survey street maps our prints are built from only cover England and Wales at the moment, so I can't make a print of a home in Northern Ireland to the standard I'd want. Our listing should have said that, and I'm sorry it didn't. I've cancelled the order with a full refund, which should reach you within a few days.

If the home is actually in England or Wales, just reply with the full address and I'll make it straight away.`
 : `I couldn't find the home from the address given (${order.address}). Could you reply with the full address, including the house number or name and the postcode? I'll make the print as soon as I have it.`}

Best wishes,
Reece
---
${ni ? 'Then cancel the order with a full refund (Orders, then Cancel). ' : 'When they reply, forward the full address to hello@ and it will be made automatically. '}Reply to this email if you want something different.`;
}
