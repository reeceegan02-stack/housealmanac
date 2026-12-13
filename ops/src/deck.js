// Renders the investor deck (deck-html.js) with Browser Rendering and emails it to the investor: the five slides sit in the email body
// as pictures (readable on a phone without opening anything), with the PDF attached and a link to it. Only the MD sends these.
import puppeteer from '@cloudflare/puppeteer';
import { deckHtml, deckText, SLIDE_W, SLIDE_H } from './deck-html.js';
import { sendMail } from './mail.js';
import { BRAND, esc, randomKey, logEvent } from './util.js';

async function renderDeck(env, html) {
  const browser = await puppeteer.launch(env.BROWSER, { keep_alive: 120000 });
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: SLIDE_W, height: SLIDE_H * 5, deviceScaleFactor: 1.5 });
    await page.setContent(html, { waitUntil: 'networkidle0', timeout: 45000 }).catch(() => {});
    await page.evaluate(() => Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 10000))]));
    await new Promise((r) => setTimeout(r, 300));
    const slides = [];
    for (let i = 0; i < 5; i++) {
      slides.push(new Uint8Array(await page.screenshot({ type: 'jpeg', quality: 86, clip: { x: 0, y: i * SLIDE_H, width: SLIDE_W, height: SLIDE_H } })));
    }
    const pdf = new Uint8Array(await page.pdf({ width: `${SLIDE_W}px`, height: `${SLIDE_H}px`, printBackground: true }));
    return { slides, pdf };
  } finally {
    await browser.close();
  }
}

// deck: from cleanDeck(). kpis: computed headline numbers. subject: without the 'House Almanac investor:' prefix (added here; the inbox
// forwards only that prefix to Reece). Returns the plain-text version (kept as the record).
// Replies to Reece pass rawSubject (already 'Re: House Almanac investor: ...'), intro (the answer above the slides) and threading headers.
export async function sendDeck(env, { subject, title, deck, kpis, signoff = 'Managing Director and Finance Director, House Almanac', rawSubject, intro, headers, fromName = 'House Almanac' }) {
  const date = new Date().toISOString();
  const meta = { title, date };
  const { slides, pdf } = await renderDeck(env, deckHtml(deck, kpis, meta));
  const base = `deck-${date.slice(0, 10)}-${randomKey(6)}`;
  await env.FILES.put(`${base}.pdf`, pdf, { metadata: { type: 'application/pdf' } });
  const pdfUrl = `${env.PUBLIC_BASE}/f/${base}.pdf`;
  const fileName = `House-Almanac-${title.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '')}-${date.slice(0, 10)}.pdf`;
  const reply = 'Questions or instructions? Just reply to this email: the MD and FD will answer.';
  const text = `${intro ? intro + '\n\n' : ''}${deckText(deck, kpis, meta)}\n\nThe slides: ${pdfUrl}\n${reply}\n\n${signoff}`;
  const img = (i) => `<p style="margin:0 0 14px"><img src="cid:slide${i + 1}" alt="Slide ${i + 1} of 5" width="600" style="display:block;width:100%;max-width:600px;height:auto;border:1px solid #ddd2bf;border-radius:6px"></p>`;
  const html = `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.45;color:#2a241e;max-width:600px">
${intro ? `<div style="margin:0 0 16px">${esc(intro).replace(/\n/g, '<br>')}</div>` : ''}<p style="margin:0 0 6px"><b>${esc(deck.verdict)}</b></p>
<p style="margin:0 0 16px;color:#5b5145">Needed from you: ${esc(deck.ask)}</p>
${slides.map((_, i) => img(i)).join('\n')}
<p style="margin:4px 0 0;font-size:13px;color:#62584c">PDF attached. Can't see the slides? <a href="${esc(pdfUrl)}" style="color:#9c3f2a">Open them here</a>.<br>${esc(reply)}<br>${esc(signoff)}</p></div>`;
  const attachments = [
    ...slides.map((b, i) => ({ content: b, filename: `slide-${i + 1}.jpg`, type: 'image/jpeg', disposition: 'inline', contentId: `slide${i + 1}` })),
    { content: pdf, filename: fileName, type: 'application/pdf', disposition: 'attachment' },
  ];
  await sendMail(env, { to: BRAND.from, bcc: false, fromName, headers,
    subject: rawSubject || `House Almanac investor: ${String(subject).replace(/^House Almanac investor:\s*/i, '')}`.slice(0, 160), text, html, attachments });
  await logEvent(env, null, 'investor_deck', { title, pdf: `${base}.pdf`, bytes: pdf.length + slides.reduce((t, b) => t + b.length, 0) });
  return { text, pdfUrl };
}
