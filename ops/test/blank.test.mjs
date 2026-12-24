// Blank historic map check (action #80): measureMaps on a synthetic page. Needs Playwright (skips without it).
import { createRequire } from 'node:module';
import { measureMaps, BLANK_BLOCK_AT, BLANK_RETRY_AT } from '../src/mapcheck.js';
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
  console.log('blank map check ok');
} finally { await browser.close(); }
