// Blank historic map check (action #80): measureMaps on a synthetic page. Needs Playwright (skips without it).
import { createRequire } from 'node:module';
import { measureMaps, renderBlocks, BLANK_BLOCK_AT, BLANK_RETRY_AT, MODERN_BLOCK_AT } from '../src/mapcheck.js';
import assert from 'node:assert/strict';
import { heroFrame, streetInFrame, HERO_BOX } from '../src/compose.js';

{ // the main map frames the home and its street; a street far away is caught
  const geo = { lat: 53.6037, lon: -2.0985 };
  const lines = [[[53.6031, -2.1012], [53.6035, -2.0996], [53.6040, -2.0978], [53.6046, -2.0960]]];
  const box = { boxW: HERO_BOX.w, boxH: HERO_BOX.h };
  const f = streetInFrame({ ...heroFrame(geo, lines), ...box }, geo, lines);
  assert.deepEqual(f, { house: true, street: 1 });
  const far = streetInFrame({ ...heroFrame(geo, null), ...box }, geo, [[[53.70, -2.30], [53.71, -2.31]]]);
  assert.equal(far.street, 0);
  assert.equal(streetInFrame({ ...heroFrame(geo, null), ...box }, geo, null).street, null);
  console.log('street in frame ok');
}

{ // actions #100/#109: what holds a proof without the vision model. Any item here means the proof is not emailed.
  const base = { images: { broken: 0, total: 80 }, osmFailed: 0, osmCount: 12, fit: { story: 1 }, frame: { house: true, street: 1 } };
  const kinds = { hero: 'historic', today: 'modern' };
  assert.deepEqual(renderBlocks({ ...base, blank: { maps: { hero: 0.04, today: 0.2 }, kinds, block_at: BLANK_BLOCK_AT } }), [], 'a good print passes');
  assert.match(renderBlocks({ ...base, blank: { maps: { hero: 0.62, today: 0.1 }, kinds } }).join(), /historic map mostly blank: 62%/);
  assert.match(renderBlocks({ ...base, blank: { maps: { hero: 0.05, today: 1 }, kinds } }).join(), /modern map \(today\) blank/);
  assert.deepEqual(renderBlocks({ ...base, blank: { maps: { hero: 0.05, today: 0.8 }, kinds } }), [], 'plain countryside on the modern map is not held');
  assert.match(renderBlocks({ ...base, osmFailed: 5 }).join(), /today's map: 5 of 12 tiles failed/);
  assert.match(renderBlocks({ ...base, images: { broken: 9, total: 80 } }).join(), /9 of 80 map tiles/);
  assert.match(renderBlocks({ ...base, frame: { house: false, street: 0 } }).join(), /home is outside.*street outline/);
  // Old renders (before 28 Dec) have no kinds: every measured map is treated as historic, as before.
  assert.equal(renderBlocks({ ...base, blank: { maps: { hero: 0.7 } } }).length, 1);
  console.log('proof hold rules ok');
}

let chromium;
try { chromium = createRequire(import.meta.url)('playwright').chromium; } catch (e) { console.log('blank test skipped: no playwright'); process.exit(0); }

// A map box drawn on a canvas: paper, with "map ink" (lines, text-like dots) on the given share of the area.
const page_html = (inkTop, dark = false, gap = 37) => `<!doctype html><body style="margin:0;background:#f4eee2">
<div data-mapcheck="hero" style="position:absolute;left:20px;top:20px;width:1000px;height:672px;border:1px solid #2a241e;overflow:hidden">
<canvas id="c" width="1000" height="672"></canvas>
<svg viewBox="0 0 1000 672" style="position:absolute;inset:0;width:100%;height:100%"><polyline points="0,300 1000,330" stroke="#9c3f2a" stroke-width="13" stroke-opacity=".34" fill="none"/></svg>
</div><script>(()=>{ // own scope: Playwright's setContent keeps globals between pages
const c=document.getElementById('c').getContext('2d');
c.fillStyle='${dark ? '#1d2430' : '#efe6d2'}';c.fillRect(0,0,1000,672);
let s=7;const rnd=()=>(s=(s*16807)%2147483647)/2147483647;
for(let i=0;i<672*1000;i+=97){const x=i%1000,y=(i/1000)|0;c.fillStyle='rgba(128,128,128,'+(rnd()*.06)+')';c.fillRect(x,y,2,2);} // paper grain
c.strokeStyle='${dark ? '#d9d2c0' : '#3a3026'}';c.lineWidth=1.2;
const from=Math.round(672*(1-${inkTop}));
for(let y=from;y<672;y+=${gap}){c.beginPath();c.moveTo(0,y);c.lineTo(1000,y+12);c.stroke();}
for(let x=0;x<1000;x+=${gap + 4}){c.beginPath();c.moveTo(x,from);c.lineTo(x+8,672);c.stroke();}
if(${gap}>60){c.font='9px serif';c.fillStyle=c.strokeStyle;for(let y=from+${gap}/2;y<672;y+=${gap})for(let x=${gap}/2;x<1000;x+=${gap + 4})c.fillText('412 1.3',x-12,y);} // field numbers and acres
})()</script></body>`;

const browser = await chromium.launch();
try {
  const pg = await browser.newPage({ viewport: { width: 1123, height: 800 } });
  // puppeteer-style screenshot({ encoding: 'base64' }) on top of Playwright
  const shim = { evaluate: (f, ...a) => a.length ? pg.evaluate(([fn, args]) => (0, eval)('(' + fn + ')')(...args), [f.toString(), a]) : pg.evaluate(f),
    screenshot: async (o) => (await pg.screenshot({ type: 'png', clip: o.clip })).toString('base64') };
  const run = async (ink, dark, gap) => { await pg.setContent(page_html(ink, dark, gap)); return measureMaps(shim); };
  const full = await run(1), third = await run(0.35), none = await run(0), darkFull = await run(1, true), rural = await run(1, false, 130);
  console.log('blank share: full map', full.maps.hero, '| map on bottom 35%', third.maps.hero, '| empty', none.maps.hero, '| dark theme full', darkFull.maps.hero, '| rural fields 130px', rural.maps.hero);
  assert.ok(rural.maps.hero < BLANK_RETRY_AT, 'big fields with field numbers are not blank');
  assert.ok(full.maps.hero < 0.1, 'a full map is not blank');
  assert.ok(darkFull.maps.hero < 0.1, 'works on a dark style');
  assert.ok(third.maps.hero > BLANK_BLOCK_AT, 'mostly empty map is blocked');
  assert.ok(none.maps.hero > 0.95, 'empty map (street highlight hidden while measuring)');
  assert.ok(BLANK_RETRY_AT < BLANK_BLOCK_AT);
  // Modern map (action #109): a missing or empty "today" map is measured separately and kept out of the historic max.
  const modernHtml = (draw) => `<!doctype html><body style="margin:0;background:#f4eee2">
<div data-mapcheck="hero" style="position:absolute;left:0;top:0;width:640px;height:400px;background:#efe6d2;overflow:hidden">${'<i style="position:absolute;left:0;width:640px;height:2px;background:#3a3026"></i>'.repeat(1)}
${Array.from({ length: 20 }, (_, i) => `<i style="position:absolute;left:0;top:${i * 20}px;width:640px;height:1px;background:#3a3026"></i><i style="position:absolute;top:0;left:${i * 32}px;height:400px;width:1px;background:#3a3026"></i>`).join('')}</div>
<div data-mapcheck="today" data-mapkind="modern" style="position:absolute;left:0;top:420px;width:484px;height:322px;background:#ecebe8;overflow:hidden">${draw ? `<svg viewBox="0 0 484 322" style="position:absolute;inset:0"></svg>
<div style="position:absolute;left:0;top:150px;width:484px;height:9px;background:#fff;border-top:2px solid #a9a9a9;border-bottom:2px solid #a9a9a9"></div>
<div style="position:absolute;left:230px;top:0;width:8px;height:322px;background:#fff;border-left:2px solid #a9a9a9;border-right:2px solid #a9a9a9"></div>
<div style="position:absolute;left:30px;top:120px;font:11px sans-serif;color:#555">Station Road</div>` : ''}</div></body>`;
  await pg.setContent(modernHtml(true)); const osm = await measureMaps(shim);
  await pg.setContent(modernHtml(false)); const osmBlank = await measureMaps(shim);
  console.log('modern map blank share: drawn', osm.maps.today, '| empty', osmBlank.maps.today, '| historic max', osm.max, '| modern max', osmBlank.modern_max);
  assert.equal(osm.kinds.today, 'modern');
  assert.ok(osm.maps.today < MODERN_BLOCK_AT, 'two roads and a label are enough');
  assert.ok(osmBlank.maps.today > MODERN_BLOCK_AT, 'an empty modern map is held');
  assert.ok(osmBlank.max < 0.1, 'the modern map does not count towards the historic max (six-inch retry)');
  assert.ok(renderBlocks({ images: { broken: 0, total: 1 }, blank: osmBlank }).some(b => /modern map/.test(b)));
  console.log('blank map check ok');
} finally { await browser.close(); }
