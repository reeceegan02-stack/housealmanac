// Print layouts for the newer editions (3 Dec 2026). The classic layout stays in compose.js, untouched.
//  - Then & Now: the same streets twice, c.1900 and today, at the same scale.
//  - Our Story: three places (e.g. where we met, got engaged, first home), each on its c.1900 map.
// Both are A3 portrait pages (297 x 420 mm) rendered by render.js exactly like the classic print.
import { esc } from './util.js';
import { nlsTileUrl } from './geo.js';
import { THEMES, normaliseStyle, frameMap, tileLayer, histTileAlts, streetSvg, homeMarker, MM, dedupeDots } from './compose.js';

const DEV = 3508 / 1123;
const SIX_INCH = (z, x, y) => `https://mapseries-tilesets.s3.amazonaws.com/os/6inchsecond/${z}/${x}/${y}.png`;
const clip = (t, n) => { t = String(t || '').trim(); return t.length <= n ? t : t.slice(0, t.lastIndexOf(' ', n)).replace(/[,;:]$/, '') + '…'; };

export const THEN_NOW_BOX = { w: 265 * MM, h: 146 * MM };
export const TRIO_BOX = { w: 265 * MM, h: 80 * MM };

// The frame both Then & Now maps share (the today tiles are fetched for exactly this frame).
export function thenNowFrame(geo, lines) {
  return frameMap({ lat: geo.lat, lon: geo.lon, lines, boxW: THEN_NOW_BOX.w, boxH: THEN_NOW_BOX.h, devicePx: DEV, maxZoom: 18, minSpan: 820 });
}

function histLayers(frame, box, layer, alts, filter) {
  const bgZ = Math.min(frame.z, 17);
  const bg = tileLayer({ ...frame, z: bgZ, scale: frame.scale * 2 ** (frame.z - bgZ), boxW: box.w, boxH: box.h, urlFor: SIX_INCH, filter });
  return bg + (layer
    ? tileLayer({ ...frame, boxW: box.w, boxH: box.h, urlFor: (z, x, y) => nlsTileUrl(layer, z, x, y), filter, altUrls: (z, x, y) => histTileAlts(alts || [], layer, z, x, y) })
    : '');
}

function head(theme, title, extraCss = '') {
  return `<!doctype html><html lang="en-GB"><head><meta charset="utf-8"><title>House Almanac — ${esc(title)}</title>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@300;400;600;700;800&family=Lora:ital,wght@0,700;1,400;1,500&family=Source+Serif+4:opsz,wght@8..60,400;8..60,600&display=block" rel="stylesheet">
<style>
@page{size:297mm 420mm;margin:0}
:root{--paper:#f4eee2;--ink:#2a241e;--soft:#5b5145;--rule:#cbbfa9;--brick:#9c3f2a;--frame:#e9e0cf}
*{box-sizing:border-box;margin:0;padding:0}
html,body{width:297mm;height:420mm;background:var(--paper)}
body{position:relative;color:var(--ink);font-family:'Source Serif 4',Georgia,serif;overflow:hidden}
.abs{position:absolute}
.eyebrow{font-family:'Inter',sans-serif;font-size:7.5pt;letter-spacing:.32em;text-transform:uppercase;color:var(--brick);font-weight:600}
.label{font-family:'Inter',sans-serif;font-size:6.6pt;letter-spacing:.18em;text-transform:uppercase;color:var(--soft);font-weight:600}
h1{font-family:'Lora',Georgia,serif;font-weight:700;font-size:46pt;line-height:1;letter-spacing:-.01em;white-space:nowrap}
.sub{font-family:'Lora',Georgia,serif;font-style:italic;font-size:14pt;color:var(--soft)}
.rule{height:0;border-top:.5mm solid var(--ink)}
.hair{height:0;border-top:.25mm solid var(--rule)}
.map{border:.35mm solid var(--ink);background:var(--frame);overflow:hidden}
.cap{font-family:'Inter',sans-serif;font-size:6.4pt;color:var(--soft);line-height:1.35}
.msg{font-family:'Lora',serif;font-style:italic;font-size:13pt;line-height:1.35}
.src{font-family:'Inter',sans-serif;font-size:5.6pt;color:var(--soft);line-height:1.45}
.ring{fill:var(--brick);fill-opacity:.13;stroke:var(--brick)}
.acc{color:var(--brick)} .inkc{color:var(--ink)}
.hl{stroke:var(--brick);stroke-opacity:.34}
.era{font-family:'Lora',serif;font-weight:700;font-size:15pt}
.era small{font-family:'Inter',sans-serif;font-weight:600;font-size:6.6pt;letter-spacing:.18em;text-transform:uppercase;color:var(--soft);margin-left:3mm}
.place{font-family:'Lora',serif;font-weight:700;font-size:13pt;line-height:1.15}
.note{font-size:9.4pt;line-height:1.35;color:var(--ink)}
.yr{font-family:'Lora',serif;font-weight:700;font-size:13pt;color:var(--brick)}
${extraCss}
</style>
<style>${theme.css}</style>
</head><body>`;
}

const FIT_SCRIPT = `<script>
window.__fit = function(){
  const r = { story: 1 };
  const t = document.getElementById('title'); let fs = 46; while (t.getBoundingClientRect().width > ${(265 * MM).toFixed(0)} && fs > 24) { fs -= 1; t.style.fontSize = fs + 'pt'; } r.title = fs;
  const box = document.querySelector('.msgbox'); const m = document.getElementById('msg'); let ms = 13;
  while (box && (box.scrollHeight > box.clientHeight + 1 || box.scrollWidth > box.clientWidth + 1) && ms > 7.5) { ms -= 0.5; m.style.fontSize = ms + 'pt'; } r.msg = ms;
  document.querySelectorAll('.fitbox').forEach(function (b) { let s = 1; while (b.scrollHeight > b.clientHeight + 1 && s > 0.7) { s -= 0.03; b.querySelectorAll('.fitme').forEach(function (i) { i.style.zoom = s; }); } r.note = Math.min(r.note || 1, s); });
  const src = document.getElementById('src'), inn = src.querySelector('.srcin'); let ss = 1; while (src.scrollHeight > src.clientHeight + 1 && ss > 0.55) { ss -= 0.03; inn.style.zoom = ss; } r.src = ss;
  return r;
};
</script>`;

function top(data) {
  return `<div class="abs eyebrow" style="left:16mm;top:15mm">The House Almanac</div>
<div class="abs label" style="right:16mm;top:15.4mm;text-align:right">${esc(dedupeDots(data.header_right))}</div>
<div class="abs rule" style="left:16mm;right:16mm;top:20mm"></div>
<h1 class="abs" id="title" style="left:16mm;top:25mm">${esc(data.title)}</h1>
<div class="abs sub" style="left:16mm;top:45mm;max-width:250mm">${esc(data.subtitle || '')}</div>`;
}

function foot(sources) {
  return `<div class="abs hair" style="left:16mm;right:16mm;top:406mm"></div>
<div class="abs src" id="src" style="left:16mm;top:407.5mm;width:265mm;height:10mm;overflow:hidden"><div class="srcin">${sources}</div></div>
${FIT_SCRIPT}
</body></html>`;
}

function messageBox(message, label, topMm, heightMm) {
  const msg = esc(message || '').replace(/\n+/g, '<br>');
  return `<div class="abs msgbox" style="left:16mm;top:${topMm}mm;width:265mm;height:${heightMm}mm;border:.35mm solid var(--ink);padding:3mm 8mm;display:flex;flex-direction:column;justify-content:center;align-items:center;text-align:center;overflow:hidden">
  <div class="msg" id="msg">${msg}</div>
  ${label ? `<div class="label acc" style="margin-top:2mm">${esc(label)}</div>` : ''}
</div>`;
}

// ---------- Then & Now ----------
// todayTiles: { frame, src } from render.js todayTiles(geo, lines, THEN_NOW_BOX, thenNowFrame(geo, lines)).
export function composeThenNow({ data, geo, lines, histLayer, histAlts = [], todayTiles, style, message }) {
  const theme = THEMES[normaliseStyle(style)];
  const box = THEN_NOW_BOX;
  const frame = todayTiles.frame;
  const hl = (w, r) => lines && lines.length
    ? streetSvg({ lines, ...frame, boxW: box.w, boxH: box.h, width: w })
    : homeMarker({ homeLat: geo.lat, homeLon: geo.lon, ...frame, boxW: box.w, boxH: box.h, r });
  const then = histLayers(frame, box, histLayer, histAlts, theme.histFilter);
  const now = tileLayer({ ...frame, boxW: box.w, boxH: box.h, urlFor: (z, x, y) => todayTiles.src[`${z}/${x}/${y}`] || '', filter: theme.todayFilter });
  const year = new Date().getFullYear();
  const sources = `Historic map: Ordnance Survey 25-inch, c.1890–1914, reproduced with the permission of the National Library of Scotland (CC-BY). Today's map: © OpenStreetMap contributors (ODbL). ${esc(clip(data.sources, 420))}`;
  const capHtml = (t, cls) => esc(t || '').replace(/^([^.]*\.)/, `<b class="${cls}">$1</b>`);

  return `${head(theme, data.title)}
${top(data)}
<div class="abs era" style="left:16mm;top:54.5mm">Then<small>${esc(data.then_label || 'Ordnance Survey, around 1900')}</small></div>
<div class="abs map" data-mapcheck="then" style="left:16mm;top:62mm;width:265mm;height:146mm">${then}${hl(13, 40)}</div>
<div class="abs cap" style="left:16mm;top:209.6mm;width:265mm">${capHtml(data.hero_caption, 'acc')}</div>

<div class="abs era" style="left:16mm;top:217mm">Now<small>${esc(data.now_label || `The same streets, ${year}`)}</small></div>
<div class="abs map" data-mapcheck="now" data-mapkind="modern" style="left:16mm;top:224.5mm;width:265mm;height:146mm">${now}${hl(13, 40)}</div>
<div class="abs cap" style="left:16mm;top:372.1mm;width:265mm">${capHtml(data.today_caption, 'inkc')}</div>

${messageBox(message, data.message_label, 380, 23)}
${foot(sources)}`;
}

// ---------- Our Story (three places) ----------
// places: [{ geo, layer, alts, label, year, name, caption }] (1 to 3 of them; three is the design).
export function composeTrio({ data, places, style, message }) {
  const theme = THEMES[normaliseStyle(style)];
  const box = TRIO_BOX;
  const pitch = 106, y0 = 56;
  const panels = places.slice(0, 3).map((p, i) => {
    const y = y0 + i * pitch;
    const frame = frameMap({ lat: p.geo.lat, lon: p.geo.lon, lines: null, boxW: box.w, boxH: box.h, devicePx: DEV, maxZoom: 18, minSpan: 760 });
    const maps = histLayers(frame, box, p.layer, p.alts, theme.histFilter);
    const ring = homeMarker({ homeLat: p.geo.lat, homeLon: p.geo.lon, ...frame, boxW: box.w, boxH: box.h, r: 30 });
    return `<div class="abs" style="left:16mm;top:${y}mm;width:265mm;display:flex;justify-content:space-between;align-items:baseline">
  <div class="eyebrow">${esc(p.label || '')}</div><div class="yr">${esc(p.year || '')}</div></div>
<div class="abs map" data-mapcheck="place${i + 1}" style="left:16mm;top:${y + 6}mm;width:265mm;height:80mm">${maps}${ring}</div>
<div class="abs fitbox" style="left:16mm;top:${y + 88.5}mm;width:265mm;height:14.5mm;overflow:hidden">
  <div class="place fitme">${esc(p.name || '')}</div>
  <div class="note fitme" style="margin-top:1mm">${esc(p.caption || '')}</div>
</div>`;
  }).join('\n');
  const sources = `Historic maps: Ordnance Survey 25-inch and six-inch, c.1890–1914, reproduced with the permission of the National Library of Scotland (CC-BY). Each circle marks the spot as it was then. ${esc(clip(data.sources, 420))}`;

  return `${head(theme, data.title)}
${top(data)}
${panels}
${messageBox(message, data.message_label, 376.5, 26.5)}
${foot(sources)}`;
}
