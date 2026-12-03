// Product catalogue (3 Dec 2026): formats (what the customer receives) and editions (what the print shows).
// No imports, so any module can use it. An order has `product` = a format key and `edition` = an edition key.
// Old orders have product framed|unframed and no edition: they are the classic edition.

// Formats. `live: false` hides a format from /buy until its Prodigi SKU and cost have been confirmed with a real quote
// (dashboard → Products → "Check print costs"). Prices are in pence and include free UK delivery.
// Prodigi quotes 3 Dec 2026 incl. VAT and delivery: A3 framed £51.66, A3 unframed £21.66, A2 framed £63.66, A2 unframed £28.86.
export const FORMATS = {
  framed: { label: 'Framed A3, black classic frame', short: 'Framed A3', pence: 8900, sku: 'GLOBAL-CFP-A3', framed: true, physical: true, live: true },
  unframed: { label: 'Unframed A3 print', short: 'A3 print', pence: 3900, sku: 'GLOBAL-HPR-A3', framed: false, physical: true, live: true },
  'framed-a2': { label: 'Framed A2 (large), classic frame', short: 'Framed A2', pence: 12900, sku: 'GLOBAL-CFP-A2', framed: true, physical: true, live: true },
  'unframed-a2': { label: 'Unframed A2 (large) print', short: 'A2 print', pence: 5500, sku: 'GLOBAL-HPR-A2', framed: false, physical: true, live: true },
  digital: { label: 'Digital file to print yourself', short: 'Digital file', pence: 1900, sku: null, framed: false, physical: false, live: true },
};

export const FRAME_COLOURS = ['black', 'white', 'natural'];

// Editions. `fields` are the extra details the order form asks for (see site/order.html); `research` is the
// number of web searches the research step may use (0 = none).
export const EDITIONS = {
  classic: { name: 'House History', line: 'The story of your home', research: 10, live: true },
  childhood: { name: 'Where You Grew Up', line: 'The street where you grew up', research: 10, live: true },
  thenandnow: { name: 'Then & Now', line: 'Your street, then and now', research: 3, live: true },
  ourstory: { name: 'Our Story', line: 'Three places that made you', research: 6, live: true },
};

export const formatOf = (order) => FORMATS[order?.product] || FORMATS.framed;
export const editionKey = (order) => (order?.edition && EDITIONS[order.edition] ? order.edition : 'classic');
export const isDigital = (order) => order?.product === 'digital';
export const skuFor = (product) => (FORMATS[product] || FORMATS.framed).sku || FORMATS.framed.sku;

// "Framed A3, black classic frame" / "Unframed A2 (large) print" / "Digital file ...", for emails.
export function productLabel(order) {
  const f = formatOf(order);
  if (!f.framed) return f.label;
  let colour = 'black';
  try { colour = JSON.parse(order.ship_json || '{}').frame_colour || 'black'; } catch { /* keep black */ }
  return f.label.replace('black classic frame', `${colour === 'natural' ? 'natural wood' : colour} frame`).replace('classic frame', `${colour === 'natural' ? 'natural wood' : colour} frame`);
}

// Rough print cost in pounds incl. VAT and delivery (for the weekly update's margin line).
export const PRINT_COST_GBP = { framed: 51.66, unframed: 21.66, 'framed-a2': 63.66, 'unframed-a2': 28.86, digital: 0 };

// Normalise free text ("Framed A2 - white frame", "digital download") to a format key.
export function formatFromText(text) {
  const t = String(text || '').toLowerCase();
  if (/digital|download|file/.test(t)) return 'digital';
  const a2 = /\ba2\b|large/.test(t);
  const unframed = /unframed|print only|no frame/.test(t);
  return (unframed ? 'unframed' : 'framed') + (a2 ? '-a2' : '');
}
export function frameColourFromText(text) {
  const t = String(text || '').toLowerCase();
  return /white/.test(t) ? 'white' : /natural|oak|wood/.test(t) ? 'natural' : 'black';
}
export function editionFromText(text) {
  const t = String(text || '').toLowerCase();
  if (/ha-ourstory|our story|three places|where we met/.test(t)) return 'ourstory';
  if (/ha-grewup|grew up|childhood/.test(t)) return 'childhood';
  if (/ha-thennow|then (and|&) now map print|then & now print/.test(t)) return 'thenandnow';
  return 'classic';
}
