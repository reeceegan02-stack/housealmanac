// Durable order pipeline: locate -> research -> render -> check -> email proof.
import { WorkflowEntrypoint } from 'cloudflare:workers';
import { NonRetryableError } from 'cloudflare:workflows';
import { ensureSchema, getOrder, updateOrder, logEvent, randomKey, bytesToBase64, extractJson, BRAND, kvGet } from './util.js';
import { geocode, streetGeometry, pickNlsLayer, streetSales, nlsCandidates, coverageProblem } from './geo.js';
import { researchStreet, reviseContent } from './research.js';
import { composeHtml } from './compose.js';
import { todayTiles, renderPrint } from './render.js';
import { sendMail, proofEmail, jpegAttachment } from './mail.js';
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
    const sales = await step.do('land registry sales', R(2), async () => {
      try { return await streetSales(geo); } catch (e) { return []; }
    });

    let data;
    if (mode === 'rerender' && order.data_json) {
      // Same content, new artwork (e.g. the agent's logo or review QR code was added).
      data = JSON.parse(order.data_json);
    } else if (mode === 'revise' && order.data_json) {
      data = await step.do(`revise v${rev}`, { ...R(2, '1 minute'), timeout: '15 minutes' }, () =>
        reviseContent(env, JSON.parse(order.data_json), order.change_notes || '', { address: order.address, message: order.message }));
    } else if (order.data_json) {
      // A previous attempt already researched this order (e.g. it failed later, at rendering): reuse it.
      data = JSON.parse(order.data_json);
    } else {
      data = await step.do('research', { ...R(2, '1 minute'), timeout: '20 minutes' }, async () => {
        const office = order.source === 'agent-preview' ? { purpose: 'office', agency: order.name, searches: 4 } : {};
        const d = await researchStreet(env, { ...geo, address: order.address, moveIn: order.move_in, message: order.message, sales, ...office });
        await updateOrder(env, order.id, { data_json: JSON.stringify(d) });
        return d;
      });
    }
    const message = (mode === 'revise' && typeof data.message === 'string') ? data.message : order.message;
    if (mode === 'rerender') await step.do('mark rerender', () => updateOrder(env, order.id, { status: 'revising' }));

    const rendered = await step.do(`render v${rev}`, { ...R(2, '1 minute'), timeout: '10 minutes' }, async () => {
      const today = await todayTiles(geo, lines);
      const agent = await agentInfo(env, order);
      const html = composeHtml({ data, geo, lines, histLayer: nls.layer, histAlts: nlsCandidates(geo), todayTiles: today, sales, style: order.style, message, agent });
      const r = await renderPrint(env, html);
      const fileKey = `print-${order.id}-v${rev}-${randomKey(10)}.jpg`;
      const proofKey = `proof-${order.id}-v${rev}-${randomKey(10)}.jpg`;
      await env.FILES.put(fileKey, r.full, { metadata: { type: 'image/jpeg' } });
      await env.FILES.put(proofKey, r.proof, { metadata: { type: 'image/jpeg' } });
      await env.FILES.put(`html-${order.id}-v${rev}`, html.replace(/data:image\/png;base64,[A-Za-z0-9+/=]+/g, ''), { metadata: { type: 'text/html' } });
      return { fileKey, proofKey, fit: r.fit, images: r.images, osmFailed: today.failed, osmCount: today.count, fullBytes: r.full.length };
    });

    const qa = await step.do(`check v${rev}`, R(2), async () => {
      const proof = await env.FILES.get(rendered.proofKey, 'arrayBuffer');
      return checkProof(env, new Uint8Array(proof), data, message, rendered, ['agent-preview', 'etsy'].includes(order.source) && rev === 0);
    });
    await logEvent(env, order.id, 'qa', { qa, rendered: { ...rendered, fileKey: undefined, proofKey: undefined }, layer: nls.layer });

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
        await sendPreviewEmail(env, { ...order, proof_key: rendered.proofKey }, geo.street || data.title, proof);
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
}

// Vision check of the proof before it goes to the customer.
export async function checkProof(env, proofBytes, data, message, rendered, strict = false) {
  const blocking = [];
  if (rendered.images.broken > Math.max(2, rendered.images.total * 0.05)) blocking.push(`${rendered.images.broken} of ${rendered.images.total} map tiles failed to load`);
  if (rendered.osmFailed > rendered.osmCount * 0.2) blocking.push(`today's map: ${rendered.osmFailed} of ${rendered.osmCount} tiles failed`);
  if (rendered.fit && rendered.fit.story < 0.8) blocking.push('story text had to shrink a lot to fit');
  // The vision reply occasionally has no JSON (about 7% of checks up to 23 Nov), and those proofs went out unchecked.
  // Now: try twice; if it is still unavailable, `strict` callers (agent office previews, Etsy orders printed without a
  // customer proof) treat that as blocking.
  let review = null, lastErr = '';
  for (let attempt = 0; attempt < 2 && !review; attempt++) {
    try {
      const { text } = await claude(env, {
        model: MODELS.research, maxTokens: 800,
        messages: [{ role: 'user', content: [
          { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: bytesToBase64(proofBytes) } },
          { type: 'text', text: `This is a low-resolution proof of a personalised A3 house-history print (the diagonal "PROOF" mark is expected).
Check only for problems that would embarrass us if printed:
1. Is the large top map a historic map with visible streets and buildings (not blank, grey or missing)?
2. Is the smaller "today" map showing a street map (not blank)?
3. Is any text cut off, overlapping other elements, or running outside its box?
4. Does the title read "${data.title}" and does the message box read: "${message}"?
5. Any obvious spelling mistakes in large text?
Reply with JSON only: {"ok": true|false, "blocking_issues": ["..."], "minor_issues": ["..."]}. ok=false only for real, visible problems.${attempt ? '\nYour reply must be that JSON object and nothing else.' : ''}` },
        ] }],
      });
      review = extractJson(text);
    } catch (e) { lastErr = e.message; }
  }
  const vision = !!review;
  if (!review) review = { blocking_issues: [], minor_issues: ['vision check unavailable: ' + lastErr] };
  if (!vision && strict) blocking.push('vision check unavailable: ' + lastErr);
  blocking.push(...(review.blocking_issues || []));
  return { ok: blocking.length === 0, blocking, minor: review.minor_issues || [], vision };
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
