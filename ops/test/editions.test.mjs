// Composes the newer editions with sample data (no network) and checks the order-form validation and mapping helpers.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { composeThenNow, composeTrio, thenNowFrame, THEN_NOW_BOX } from '../src/compose-editions.js';
import { tilesNeeded } from '../src/compose.js';
import { validateForm, formSessionToOrder } from '../src/buy.js';
import { formatFromText, frameColourFromText, editionFromText, productLabel, skuFor } from '../src/products.js';

const outDir = process.argv[2] || '/tmp';
const geo = { lat: 53.4847, lon: -2.2316, street: 'Anita Street', town: 'Manchester' };
const lines = [[[53.48455, -2.2327], [53.48475, -2.2316], [53.48495, -2.2305]]];
const frame = thenNowFrame(geo, lines);
const need = tilesNeeded({ ...frame, boxW: THEN_NOW_BOX.w, boxH: THEN_NOW_BOX.h });
assert.ok(need.length > 10 && need.length < 140, 'today tiles for Then & Now: ' + need.length);
const tn = {
  title: '14 Anita Street', subtitle: 'Ancoats · Manchester, then and now', header_right: 'Ancoats · Manchester · M4',
  hero_caption: 'Anita Street is highlighted. Built in the 1890s as Sanitary Street, it stands beside Victoria Square, with mills along the Rochdale Canal to the south.',
  today_caption: 'The same streets today. The terraces and Victoria Square survive as homes, while most of the mills around them have become flats and offices.',
  message_label: 'Anita Street · Manchester', sources: 'Historic England; Manchester City Council; Wikipedia, "Ancoats".',
};
for (const style of ['heritage', 'midnight']) {
  const html = composeThenNow({ data: tn, geo, lines, histLayer: 'lancashire', histAlts: ['lancashire'], todayTiles: { frame, src: {} }, style, message: 'Welcome home, Sam & Alex.\nMay your story here be a happy one.' });
  assert.ok(html.includes('id="title"') && html.includes('__fit') && html.includes('Then<small>'));
  fs.writeFileSync(`${outDir}/ha_thennow_${style}.html`, html);
}
const places = [
  { geo: { lat: 53.4876, lon: -2.2337 }, layer: 'lancashire', alts: [], label: 'Where we met', year: '2014', name: 'The Marble Arch, Rochdale Road', caption: 'A public house has stood on this corner since 1888, built for McKenna\'s Harpurhey Brewery with a glazed-tile interior that survives today.' },
  { geo: { lat: 53.5340, lon: -2.2560 }, layer: 'lancashire', alts: [], label: 'Where we got engaged', year: '2019', name: 'Heaton Park, Prestwich', caption: 'In 1900 this was still the private park of the Earls of Wilton. Manchester Corporation bought it in 1902 and opened it to the public.' },
  { geo: { lat: 53.4847, lon: -2.2316 }, layer: 'lancashire', alts: [], label: 'Our first home', year: '2021', name: '14 Anita Street, Ancoats', caption: 'Built in the 1890s as Sanitary Street, model housing put up by Manchester Corporation with running water and its own lavatory for every home.' },
];
const trio = { title: 'Sam & Alex', subtitle: 'Three places that made us', header_right: 'Est. 2014', message_label: 'Sam & Alex · 2014 to always', sources: 'Historic England; Friends of Heaton Park; Wikipedia.' };
for (const style of ['heritage', 'sage']) {
  const html = composeTrio({ data: trio, places, style, message: 'Three places, one story.\nHappy anniversary, with all my love.' });
  assert.equal((html.match(/class="abs map"/g) || []).length, 3);
  fs.writeFileSync(`${outDir}/ha_trio_${style}.html`, html);
}

// Order form validation
const ok = (b) => { const v = validateForm(b); assert.ok(v.order, JSON.stringify(v)); return v.order; };
const bad = (b, field) => { const v = validateForm(b); assert.equal(v.field, field, JSON.stringify(v)); };
ok({ edition: 'classic', format: 'framed', frame: 'white', address: '14 Anita Street, Manchester M4 5DG', move_in: '2025', message: 'Hi\nthere' });
assert.equal(ok({ edition: 'classic', format: 'unframed', frame: 'white', address: '14 Anita Street, Manchester M4 5DG' }).frame, '');
bad({ edition: 'classic', format: 'framed', address: '14 Anita Street, Manchester' }, 'address');
bad({ edition: 'classic', format: 'framed', address: '1 High Street, Belfast BT1 1AA' }, 'address');
bad({ edition: 'classic', format: 'framed', address: '1 High Street, Glasgow G1 1AA' }, 'address');
ok({ edition: 'classic', format: 'framed', address: '1 High Street, Guildford GU1 3AA' }); // GU is not Glasgow
assert.equal(ok({ edition: 'classic', format: 'framed-a2', frame: 'natural', address: '14 Anita Street, Manchester M4 5DG' }).frame, 'natural');
bad({ edition: 'classic', format: 'poster', address: '14 Anita Street, Manchester M4 5DG' }, 'format');
bad({ edition: 'nope', format: 'framed', address: '14 Anita Street, Manchester M4 5DG' }, 'edition');
bad({ edition: 'childhood', format: 'digital', address: '14 Anita Street, Manchester M4 5DG', from_year: '84' }, 'from_year');
bad({ edition: 'childhood', format: 'digital', address: '14 Anita Street, Manchester M4 5DG', from_year: '1990', to_year: '1980' }, 'to_year');
const story = { edition: 'ourstory', format: 'digital', names: 'Sam & Alex', p1_label: 'Where we met', p1_address: 'The Marble Arch, Rochdale Road, Manchester', p1_year: '2014',
  p2_label: 'Engaged', p2_address: 'Heaton Park, Manchester', p3_label: 'First home', p3_address: '14 Anita Street, Manchester M4 5DG', p3_year: '2021' };
assert.equal(ok(story).places.length, 3);
bad({ ...story, p3_address: '' , p3_label: '' }, 'p3_address');
bad({ ...story, p2_address: 'City Hall, Belfast' }, 'p2_address');
bad({ ...story, names: '' }, 'names');
const long = ok({ edition: 'classic', format: 'framed', address: '14 Anita Street, Manchester M4 5DG', message: 'x'.repeat(500) + '\n2\n3\n4' });
assert.ok(long.message.length <= 160);

// Paid form session -> order
const o = formSessionToOrder({ id: 'cs_1', amount_total: 8900, customer_details: { email: 'a@b.co', name: 'Sam Sample' }, shipping_details: { name: 'Sam Sample', address: { line1: '1 A St', city: 'Leeds', postal_code: 'LS1 1AA', country: 'GB' } },
  metadata: { ha_form: '1', edition: 'ourstory', format: 'framed', frame: 'natural', style: 'sage', address: 'x / y / z', names: 'Sam & Alex', p1_label: 'A', p1_address: 'x', p1_year: '2014', p2_label: 'B', p2_address: 'y', p3_label: 'C', p3_address: 'z' } });
assert.equal(o.product, 'framed'); assert.equal(o.edition, 'ourstory'); assert.equal(JSON.parse(o.ship_json).frame_colour, 'natural'); assert.equal(JSON.parse(o.extra_json).places.length, 3);

// Text mapping (Etsy variations and SKUs)
assert.equal(formatFromText('Framed A3, black classic frame'), 'framed');
assert.equal(formatFromText('Unframed A3 print'), 'unframed');
assert.equal(formatFromText('Framed A2 (large), white frame'), 'framed-a2');
assert.equal(formatFromText('Unframed A2 print'), 'unframed-a2');
assert.equal(formatFromText('Digital file'), 'digital');
assert.equal(formatFromText('Personalised House History Print, Old Map of Your Street Then and Now, New Home Gift, Housewarming Present, Framed A3 Street History'), 'framed');
assert.equal(frameColourFromText('Framed A3, natural wood frame'), 'natural');
assert.equal(frameColourFromText('Framed A3, black classic frame'), 'black');
assert.equal(editionFromText('HA-OURSTORY'), 'ourstory'); assert.equal(editionFromText('HA-GREWUP'), 'childhood'); assert.equal(editionFromText('HA-THENNOW'), 'thenandnow'); assert.equal(editionFromText('HA-CLASSIC'), 'classic');
assert.equal(productLabel({ product: 'framed', ship_json: '{"frame_colour":"white"}' }), 'Framed A3, white frame');
assert.equal(productLabel({ product: 'unframed' }), 'Unframed A3 print');
assert.equal(skuFor('unframed'), 'GLOBAL-HPR-A3'); assert.equal(skuFor(undefined), 'GLOBAL-CFP-A3');
console.log('editions ok; then-and-now today tiles:', need.length, 'zoom', frame.z);
