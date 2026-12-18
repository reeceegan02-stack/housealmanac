// House Almanac operations worker: Stripe orders -> research -> proof -> Prodigi, plus inbox and schedules.
import { OrderWorkflow } from './workflow.js';
import { ingestStripeSession, reconcileStripe } from './stripe-orders.js';
import { systemsCheck } from './check.js';
import { cachedStatus, buildStatus } from './status.js';
import { AgentWorkflow, startAgent } from './agent.js';
import { OutreachWorkflow, startDailyOutreach, findProspects, samplesStatus, startPreview } from './outreach.js';
import { ensureSchema, json, getOrder, logEvent, updateOrder, now, fileUrl, kvGet } from './util.js';
import { verifyStripe, stripeGet, sessionToOrder } from './stripe.js';
import { createOrder, startOrderWorkflow } from './orders.js';
import { handleInbound } from './inbox.js';
import { runScheduled, weeklySummary } from './cron.js';
import { sendMail, orderReceivedEmail, approvedEmail } from './mail.js';
import { createPrintOrder } from './prodigi.js';
import { etsyConnect, etsyCallback, pollEtsy } from './etsy.js';
import { VoucherWorkflow, redeemVoucher } from './voucher.js';
import { adsScript, adsReport, adsCommands, adsAdminCommand, adsSummary } from './ads.js';
import { setLinkRedirects } from './stripe.js';

export { OrderWorkflow, OutreachWorkflow, AgentWorkflow, VoucherWorkflow };

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    const p = url.pathname;
    try {
      if (p === '/' || p === '/health') {
        // (version also in the x-ha-version header)
        const keys = Object.fromEntries(['ANTHROPIC_API_KEY', 'STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET', 'PRODIGI_API_KEY', 'ETSY_KEYSTRING'].map((k) => [k, !!env[k]]));
        return json({ ok: true, service: 'housealmanac-ops', time: now(), keys });
      }

      // Privacy-safe status snapshot for the maintenance agents (rebuilt every 30 min by the cron).
      if (p === '/status.json') { // cached snapshot, plus the investor plan's live progress (no personal data: stage and sizes only)
        const st = await cachedStatus(env);
        try { st.investor_plan_live = JSON.parse(await kvGet(env, 'investor_plan_status') || 'null'); } catch { /* none */ }
        return json(st);
      }

      // Public print/proof files (unguessable keys) for Prodigi and email links.
      if (p.startsWith('/f/')) {
        const key = decodeURIComponent(p.slice(3));
        const obj = await env.FILES.getWithMetadata(key, 'arrayBuffer');
        if (!obj.value) return new Response('Not found', { status: 404 });
        const dl = (url.searchParams.get('dl') || '').replace(/[^A-Za-z0-9._-]/g, '').slice(0, 80); // ?dl=<name> downloads instead of opening
        return new Response(obj.value, { headers: { 'content-type': obj.metadata?.type || 'application/octet-stream', 'cache-control': 'private, max-age=3600', ...(dl ? { 'content-disposition': `attachment; filename="${dl}"` } : {}) } });
      }

      if (p === '/stripe/webhook' && req.method === 'POST') return stripeWebhook(req, env, ctx);
      // Order form on housealmanac.co.uk/order (all editions and formats) → Stripe Checkout (CORS).
      if (p === '/buy' || p === '/buy/catalogue') { await ensureSchema(env); const b = await import('./buy.js'); return p === '/buy' ? b.buy(req, env) : b.catalogue(req); }
      if (p === '/dashboard/action' && req.method === 'POST') { await ensureSchema(env); const d = await import('./dashboard.js'); return d.dashboardAction(req, env); }
      if (p === '/voucher/redeem') return redeemVoucher(req, env); // from housealmanac.co.uk/redeem (CORS)
      if (p === '/hit') { await ensureSchema(env); const m = await import('./metrics.js'); return m.recordHit(req, env); } // cookieless page-view count from the website
      // Reece's private dashboard: the page is static; its data needs the key from his secret link (see dashboard.js).
      if (p === '/dashboard' || p === '/dashboard/') { const d = await import('./dashboard.js'); return d.dashboardPage(); }
      if (p === '/dashboard/data') { await ensureSchema(env); const d = await import('./dashboard.js'); return d.dashboardData(req, env); }
      // The agent training camp (camp.js): page and data behind the dashboard key; RBC OS reads a role's playbook with the same key.
      const HTMLH = { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' };
      if (p === '/camp' || p === '/camp/') { await ensureSchema(env); const c = await import('./camp.js'); return new Response(await c.campPageLive(env), { headers: HTMLH }); }
      if (p === '/camp/tests') { const c = await import('./camp.js'); return new Response(c.testsPageHtml(), { headers: HTMLH }); }
      if (p === '/camp/sims') { const c = await import('./camp.js'); return new Response(c.simsPageHtml(), { headers: HTMLH }); }
      if (p === '/camp/classic') { const c = await import('./camp.js'); return new Response(c.campPageHtml(), { headers: HTMLH }); }
      if (p === '/camp/designs') { await ensureSchema(env); const c = await import('./camp.js'); return new Response(await c.designsPageHtml(env), { headers: HTMLH }); }
      const dzM = p.match(/^\/camp\/design\/(\d+)$/);
      if (dzM) { await ensureSchema(env); const c = await import('./camp.js'); const h = await c.designPage(env, Number(dzM[1])); return new Response(h || 'Not ready yet.', { status: h ? 200 : 404, headers: HTMLH }); }
      const ivM = p.match(/^\/camp\/interview\/(\d+)(\/(data|ask|decide))?$/);
      if (ivM && !ivM[3]) { const c = await import('./camp.js'); return new Response(c.interviewPageHtml(ivM[1]), { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' } }); }
      const simM = p.match(/^\/camp\/sim\/(\d+)\/data$/);
      if (p === '/camp/data' || p === '/camp/playbook' || p === '/camp/rate' || p === '/camp/design/pick' || p === '/camp/sims/data' || p === '/camp/tests/data' || simM || ivM) {
        await ensureSchema(env);
        const d = await import('./dashboard.js'); const c = await import('./camp.js');
        // /camp/data: the dashboard key. /camp/playbook also takes its own read-only key (x-camp-key) so RBC OS needn't hold the dashboard key.
        const eq = (g, w) => { if (!w || !g || g.length !== w.length) return false; let x = 0; for (let i = 0; i < w.length; i++) x |= g.charCodeAt(i) ^ w.charCodeAt(i); return x === 0; };
        const ok = eq(req.headers.get('x-dash-key') || '', await d.dashKey(env)) || (p === '/camp/playbook' && eq(req.headers.get('x-camp-key') || '', await c.playbookKey(env)));
        const diff = !ok;
        const H = { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' };
        if (diff) return new Response(JSON.stringify({ error: 'locked' }), { status: 403, headers: H });
        if (p === '/camp/data') return new Response(JSON.stringify(await c.campSnapshot(env, { full: true })), { headers: H });
        if (p === '/camp/tests/data') return new Response(JSON.stringify(await c.testsData(env)), { headers: H });
        if (p === '/camp/sims/data') return new Response(JSON.stringify(await c.simList(env)), { headers: H });
        if (simM) return new Response(JSON.stringify(await c.simDetail(env, Number(simM[1])) || { error: 'not found' }), { headers: H });
        if (p === '/camp/design/pick') { const body = await req.json().catch(() => ({})); return new Response(JSON.stringify({ result: await c.pickDesign(env, Number(body.n) || 0) }), { headers: H }); }
        // Reece rates an anonymous answer (good / ok / bad); the markers learn his taste from it.
        if (p === '/camp/rate') {
          if (req.method === 'POST') { const body = await req.json().catch(() => ({})); return new Response(JSON.stringify(await c.rateAnswer(env, Number(body.result_id), body.verdict, body.note || '')), { headers: H }); }
          return new Response(JSON.stringify(await c.nextToRate(env) || { none: true }), { headers: H });
        }
        if (ivM) {
          const id = Number(ivM[1]);
          if (ivM[3] === 'data') { const d = await c.interviewData(env, id); return new Response(JSON.stringify(d || { error: 'not found' }), { status: d ? 200 : 404, headers: H }); }
          if (req.method !== 'POST') return new Response(JSON.stringify({ error: 'POST only' }), { status: 405, headers: H });
          const body = await req.json().catch(() => ({}));
          if (ivM[3] === 'ask') return new Response(JSON.stringify(await c.interviewAsk(env, id, body.q)), { headers: H });
          return new Response(JSON.stringify({ result: await c.interviewDecide(env, id, body.decision === 'hire' ? 'hire' : 'not_yet', body.note || '') }), { headers: H });
        }
        const pb = await c.campPlaybook(env, url.searchParams.get('track') || 'rbc', url.searchParams.get('role') || '');
        return new Response(JSON.stringify(pb || { error: 'unknown role', roles: Object.fromEntries(Object.entries(c.ROLES).map(([t, r]) => [t, Object.keys(r)])) }), { status: pb ? 200 : 404, headers: H });
      }
      // Google Ads monitor (a script inside the Ads account loads its code here, reports stats, picks up commands).
      // Agent unframed option: stable link in emails → fresh Stripe Checkout.
      const payM = p.match(/^\/pay\/(HA-[A-Z0-9]{4,12})\/(unframed|framed)$/);
      if (payM) { await ensureSchema(env); const ag = await import('./agents.js'); return payM[2] === 'unframed' ? ag.payUnframed(env, payM[1]) : ag.payFramedSample(env, payM[1]); }
      if (p === '/ads/script.js') return adsScript(env);
      if (p === '/ads/commands') { await ensureSchema(env); return adsCommands(env); }
      if (p === '/ads/report' && req.method === 'POST') { await ensureSchema(env); return adsReport(req, env); }
      if (p === '/etsy/connect') { await ensureSchema(env); return etsyConnect(env); }
      if (p === '/etsy/callback') { await ensureSchema(env); return etsyCallback(env, url); }

      if (p.startsWith('/admin/')) {
        if (!env.ADMIN_KEY || req.headers.get('x-admin-key') !== env.ADMIN_KEY) return json({ error: 'forbidden' }, 403);
        return await admin(req, env, url);
      }
      return json({ error: 'not found' }, 404);
    } catch (e) {
      console.error(e);
      return json({ error: e.message }, 500);
    }
  },

  async email(message, env, ctx) {
    try {
      await handleInbound(message, env, ctx);
    } catch (e) {
      console.error('inbound failed', e);
      try { await logEvent(env, null, 'inbox_error', e.message); } catch {}
    }
  },

  async scheduled(event, env, ctx) {
    ctx.waitUntil(runScheduled(event, env));
  },
};

async function stripeWebhook(req, env, ctx) {
  const payload = await req.text();
  const ok = await verifyStripe(env, payload, req.headers.get('stripe-signature') || '');
  if (!ok) return json({ error: 'bad signature' }, 400);
  const evt = JSON.parse(payload);
  await ensureSchema(env);
  if (evt.type === 'checkout.session.completed' || evt.type === 'checkout.session.async_payment_succeeded') {
    const s0 = evt.data.object;
    if (s0.payment_status !== 'paid') return json({ received: true, skipped: 'not paid' });
    const r = await ingestStripeSession(env, s0.id);
    return json({ received: true, ...r });
  }
  return json({ received: true, ignored: evt.type });
}

async function admin(req, env, url) {
  await ensureSchema(env);
  const p = url.pathname.replace(/^\/admin/, '');
  const body = req.method === 'POST' ? await req.json().catch(() => ({})) : {};

  if (p === '/orders') {
    const { results } = await env.DB.prepare('SELECT id, created_at, source, status, product, amount_pence, address, email, revision, prodigi_id, notes FROM orders ORDER BY created_at DESC LIMIT 100').all();
    return json(results);
  }
  let m = p.match(/^\/order\/([^/]+)$/);
  if (m) {
    const o = await getOrder(env, m[1]);
    const { results } = await env.DB.prepare('SELECT * FROM events WHERE order_id = ? ORDER BY id').bind(m[1]).all();
    return json({ order: o, proof: o?.proof_key ? fileUrl(env, o.proof_key) : null, print: o?.file_key ? fileUrl(env, o.file_key) : null, events: results });
  }
  m = p.match(/^\/order\/([^/]+)\/restart$/);
  if (m) {
    const o = await getOrder(env, m[1]);
    const id = await startOrderWorkflow(env, o.id, body.mode || 'new', o.revision || 0, Date.now() % 100000);
    return json({ started: id });
  }
  m = p.match(/^\/order\/([^/]+)\/approve$/);
  if (m) {
    const o = await getOrder(env, m[1]);
    const po = await createPrintOrder(env, o, fileUrl(env, o.file_key));
    await updateOrder(env, o.id, { status: 'printing', prodigi_id: po.id });
    if (body.notify && o.email) { const t = approvedEmail(o); await sendMail(env, { to: o.email, subject: t.subject, text: t.text, orderId: o.id }); }
    return json({ prodigi: po.id, stage: po.status?.stage });
  }
  m = p.match(/^\/order\/([^/]+)\/set$/);
  if (m) { await updateOrder(env, m[1], body); return json({ ok: true }); }
  if (p === '/test-order' && req.method === 'POST') {
    const order = await createOrder(env, {
      source: body.source || 'test', email: body.email, name: body.name || 'Test', product: body.product || 'framed', amount_pence: 0,
      address: body.address, message: body.message || '', move_in: body.move_in || '', style: body.style || 'heritage',
      ship_json: JSON.stringify(body.ship || {}), external_ref: null,
    });
    return json(order);
  }
  if (p === '/prospects' && req.method === 'POST') {
    for (const x of body.prospects || []) {
      await env.DB.prepare(`INSERT INTO prospects (email, agency, company, area, status, last_contact, followup_due, notes) VALUES (?,?,?,?,?,?,?,?)
        ON CONFLICT(email) DO UPDATE SET agency=excluded.agency, company=excluded.company, area=excluded.area, status=excluded.status, last_contact=excluded.last_contact, followup_due=excluded.followup_due, notes=excluded.notes`)
        .bind(x.email.toLowerCase(), x.agency, x.company || null, x.area || null, x.status || 'new', x.last_contact || null, x.followup_due || null, x.notes || null).run();
    }
    const { results } = await env.DB.prepare('SELECT * FROM prospects ORDER BY agency').all();
    return json(results);
  }
  if (p === '/prospects') return json((await env.DB.prepare('SELECT * FROM prospects ORDER BY agency').all()).results);
  if (p === '/events') {
    const kind = url.searchParams.get('kind'), lim = Number(url.searchParams.get('limit') || 50);
    return json((kind ? await env.DB.prepare('SELECT * FROM events WHERE kind = ? ORDER BY id DESC LIMIT ?').bind(kind, lim).all()
      : await env.DB.prepare('SELECT * FROM events ORDER BY id DESC LIMIT ?').bind(lim).all()).results);
  }
  if (p === '/send' && req.method === 'POST') return json(await sendMail(env, body));
  if (p === '/summary' && req.method === 'POST') { const r = await weeklySummary(env, { dry: !!body.dry }); return json(r || { ok: true }); }
  if (p === '/etsy/poll' && req.method === 'POST') return json(await pollEtsy(env));
  if (p === '/metrics/sync' && req.method === 'POST') { const m = await import('./metrics.js'); return json({ ledger: await m.syncLedger(env, true), etsy: await m.etsyListingStats(env) }); }
  if (p === '/stripe/reconcile' && req.method === 'POST') return json(await reconcileStripe(env));
  if (p === '/check') return json(await systemsCheck(env));
  if (p === '/status/rebuild' && req.method === 'POST') return json(await buildStatus(env));
  if (p === '/camp/markers') { const c = await import('./camp.js'); return json(await c.markerDetail(env)); }
  if (p === '/agent/run' && req.method === 'POST') return json(await startAgent(env, ['growth', 'improve', 'camp_design', 'camp_tick', 'sim_run'].includes(body.agent) ? body.agent : 'ops', 'manual-' + Date.now()));
  if (p === '/outbox') return json((await env.DB.prepare('SELECT id, created_at, to_email, outlet, kind, subject, text, status, sent_at, source_url FROM outbox_queue ORDER BY created_at DESC LIMIT 100').all()).results);
  // Admin-only: how long each key is (never the value), to spot empty or mis-pasted secrets.
  if (p === '/keys') return json(Object.fromEntries(['ANTHROPIC_API_KEY', 'STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET', 'PRODIGI_API_KEY', 'ETSY_KEYSTRING', 'ETSY_SHARED_SECRET']
    .map((k) => [k, typeof env[k] === 'string' ? env[k].length : null])));
  if (p === '/outreach/run' && req.method === 'POST') return json(await startDailyOutreach(env, new Date()));
  if (p === '/outreach/find' && req.method === 'POST') return json(await findProspects(env, body.area));
  if (p === '/samples') return json(await samplesStatus(env));
  if (p === '/outreach/resend-previews' && req.method === 'POST') {
    const { resendPreviews } = await import('./outreach.js');
    return json(await resendPreviews(env, { dry: body.dry !== false, before: body.before }));
  }
  if (p.startsWith('/order/') && p.endsWith('/resend-proof') && req.method === 'POST') {
    // Re-send an order's latest proof (shown in the email body) with a short apology line.
    const id = p.split('/')[2];
    const o = await env.DB.prepare('SELECT * FROM orders WHERE id = ?').bind(id).first();
    if (!o?.proof_key) return json({ error: 'no proof' }, 404);
    const { proofEmail, sendMail: send } = await import('./mail.js');
    const data = JSON.parse(o.data_json || '{}');
    const t = proofEmail(o, data, o.revision || 0);
    const to = o.source.startsWith('agent-') ? (JSON.parse(o.ship_json || '{}').agent_email || o.email) : o.email;
    const bytes = new Uint8Array(await env.FILES.get(o.proof_key, 'arrayBuffer'));
    await send(env, { to, subject: t.subject, orderId: o.id, text: `Apologies: the picture didn't come through on my last email, so here it is again.\n\n${t.text}`,
      inlineImage: { bytes, filename: `House-Almanac-proof-${o.id}.jpg`, url: `${env.PUBLIC_BASE}/f/${o.proof_key}` } });
    return json({ resent: to });
  }
  if (p === '/ads') return json({ summary: await adsSummary(env), report: JSON.parse(await kvGet(env, 'ads_report') || 'null') });
  if (p === '/stripe/session-test' && req.method === 'POST') {
    // Can our restricted key create (and expire) a one-off Checkout Session? Nothing is charged.
    const { stripePost } = await import('./stripe.js');
    try {
      const sess = await stripePost(env, '/checkout/sessions', { mode: 'payment', 'line_items[0][quantity]': '1',
        'line_items[0][price_data][currency]': 'gbp', 'line_items[0][price_data][unit_amount]': '3900',
        'line_items[0][price_data][product_data][name]': 'Permission test (not for sale)', success_url: 'https://housealmanac.co.uk/' });
      let expired = null;
      try { expired = (await stripePost(env, `/checkout/sessions/${sess.id}/expire`, {})).status; } catch (e) { expired = 'expire failed: ' + e.message.slice(0, 120); }
      return json({ create: 'ok', status: sess.status, expired });
    } catch (e) { return json({ create: 'failed', error: e.message.replace(/[rs]k_\w+/g, '[key]').slice(0, 300) }); }
  }
  if (p === '/prodigi/quote' && req.method === 'POST') return json(await (await import('./prodigi.js')).quoteSkus(env, body.skus || []));
  if (p === '/ads/command' && req.method === 'POST') return json(await adsAdminCommand(env, body));
  if (p === '/ads/offline' && req.method === 'POST') { await (await import('./util.js')).kvSet(env, 'ads_offline_enabled', body.enabled ? 'true' : 'false'); return json({ ok: true, enabled: !!body.enabled }); }
  if (p === '/stripe/link-redirects' && req.method === 'POST') return json(await setLinkRedirects(env, { dry: !!body.dry }));
  if (p === '/vouchers') return json((await env.DB.prepare('SELECT * FROM vouchers ORDER BY created_at DESC LIMIT 100').all()).results);
  if (p === '/voucher/test' && req.method === 'POST') {
    // A voucher without a Stripe payment (session_id 'test-...'), to check the PDF, the email and redemption.
    const { createVoucherFromSession } = await import('./voucher.js');
    const fake = { id: 'test-' + Date.now(), amount_total: 0, payment_link: null, customer_details: { email: body.email || 'hello@housealmanac.co.uk', name: body.name || 'Test Buyer' },
      custom_fields: [['Who is it for? (name on the voucher)', body.recipient], ['From (your name on the voucher)', body.from_name], ['Short message on the voucher', body.message]]
        .map(([l, v]) => ({ label: { custom: l }, text: { value: v || '' } })) };
    const r = await createVoucherFromSession(env, fake);
    if (body.product === 'unframed' || body.product === 'framed') await env.DB.prepare('UPDATE vouchers SET product = ? WHERE code = ?').bind(body.product, r.voucher).run();
    return json(r);
  }
  if (p === '/outreach/preview' && req.method === 'POST') {
    const pr = await env.DB.prepare('SELECT * FROM prospects WHERE email = ?').bind(String(body.email || '').toLowerCase()).first();
    return pr ? json(await startPreview(env, pr)) : json({ error: 'no such prospect' }, 404);
  }
  return json({ error: 'unknown admin route' }, 404);
}
