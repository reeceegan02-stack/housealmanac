import { AGENT_UNFRAMED } from './pricing.js';
import { FORMATS } from './products.js';
// Business facts the inbox assistant may rely on. Keep in sync with the website.
export const KB = `House Almanac (housealmanac.co.uk) makes personalised A3 prints about the history of a home and its street.
Trading name of Reece Egan-Sheath, a sole trader in Manchester. Email: hello@housealmanac.co.uk. Not VAT-registered.

Products and prices (free UK delivery included):
- Framed A3 (black classic frame as standard, or white or natural wood at no extra cost: they just say which when they approve the proof; acrylic glazing, ready to hang): £89. Order: https://buy.stripe.com/4gM14p7UJfBSffW9512wU00
- Unframed A3 print on heavyweight 308gsm cotton art paper (Hahnemühle Photo Rag), sent rolled in a sturdy tube: £39. Order: https://buy.stripe.com/00waEZ1wlblC5Fm3KH2wU01
- Gift vouchers (https://housealmanac.co.uk/gift): framed £89 (https://buy.stripe.com/28EcN74IxdtKebS2GD2wU03) or unframed £39 (https://buy.stripe.com/6oUdRb0shfBSffW1Cz2wU04). Emailed to the buyer straight away as a printable PDF with a code (GIFT-XXXX-XXXX), so they can be bought right up to Christmas Day, after the 9 December order date. Valid 12 months. The recipient redeems it at https://housealmanac.co.uk/redeem with their address, then gets a proof to approve as normal. Unused vouchers can be refunded within 14 days of purchase. Lost voucher: we resend the code to the buyer's email. A voucher covers one print; no cash alternative.
- Order form for every print and format: https://housealmanac.co.uk/order
- Other prints (same prices and formats, ordered at https://housealmanac.co.uk/order): "Where You Grew Up" (the House History print written about a childhood home and the years a family lived there), "Then & Now" (the street shown twice, large: around 1900 and today, with short captions), and "Our Story" (three places that matter to a couple or family, e.g. where they met, got engaged and first lived, each on the map of around 1900 with a circle on the spot).
- Formats on sale: ${Object.values(FORMATS).filter(f => f.live).map(f => `${f.label} £${f.pence / 100}`).join('; ')}. Frame colours black, white or natural wood at no extra cost.
- Digital file (£19): a print-ready A3 image (300 dpi JPG) sent by email as a download link, usually within a few hours and always within 2 working days. No proof step and nothing is posted; changes are free (they reply saying what to change and get a new file); it can't be cancelled or refunded once sent unless faulty; the download link works for 90 days; for personal use. It prints well at A3 or A2 at a print shop and at A4 at home.
- Also on Etsy (shop HouseAlmanac).
- Estate agents: completion gifts, framed and delivered to the branch, with the agency's logo and a QR code to their review page. £75 per print, paid online up front (https://buy.stripe.com/00w14pgrf75m1p62GD2wU02). After an agency's first paid order we email them code AGENCY10 for £10 off every later print (£65).${AGENT_UNFRAMED ? ' Agents can also choose an unframed A3 print on heavyweight cotton paper (for the buyer to frame) at £39, paid per print.' : ''} Free office samples (while they last): agencies emailed from 31 Dec 2026 get their office print unframed and free (no framed option); those emailed 20 Nov-30 Dec 2026 were also offered it framed for £30, and agencies emailed before 20 Nov were offered it framed and free: we honour what each was offered. Always paid up front per print: no monthly invoicing, credit accounts or payment terms. Agents send the buyer's new address and their message, we email a free proof, they pay when they approve. Details: https://housealmanac.co.uk/agents
- Four styles: Heritage (default), Modern, Midnight, Sage.
- UK delivery only for now. England and Wales addresses.

What's on a print: the street on an Ordnance Survey 25-inch map from around 1890-1914 (National Library of Scotland), the same area on today's map (OpenStreetMap), a short history of the street, a timeline, recorded house prices on the street from HM Land Registry (house numbers and the customer's own home's sales are left off), and a personal message.

Process and timing: proof by email within 2 working days of ordering. The customer replies "approved" or asks for changes (unlimited reasonable changes). After approval, printing and dispatch take 2-4 working days, then 1-2 days delivery. Christmas: order by 9 December for delivery before Christmas; after that, a gift voucher.

Policies: personalised items can't be returned for change of mind once the proof is approved (Consumer Contracts Regulations exemption). Before approval, an order can be cancelled for a full refund. Damaged or faulty prints are replaced free (ask for a photo). Factual errors are reprinted free within 60 days.
Press, bloggers, local groups and partners we've pitched may have a free digital print of a street of their choice (they send the address); if they want it framed it's £89.
The name: an almanac is a book of dates, records and facts (like the old farmers' almanacs); a House Almanac print is that for one house: its maps, timeline, story and street sales, framed.
AI: don't bring it up. If someone sincerely asks whether AI is used, or whether they're talking to a person, answer honestly in a sentence: we use software, including AI tools, to help research and draft, every fact comes from a named source, the customer approves a proof first, and Reece runs the business. Never deny it.
New-build homes: the print tells the story of the land before it was built on.
Privacy: print files are deleted 90 days after delivery. Full terms: housealmanac.co.uk/terms, privacy: /privacy, returns: /returns.`;
