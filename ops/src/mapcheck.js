// Blank historic map check (24 Dec 2026, action #80). Kept apart from render.js so tests can load it without puppeteer.
// The vision check kept finding "the large top historic map is mostly blank" (4 in the week to 22 Dec) while every
// tile had loaded (broken_tiles 0): the tiles came back as empty paper. So each historic map (marked data-mapcheck in
// the layouts) is measured from pixels: the map is cut into CELL_PX squares and a square counts as blank when almost
// none of its pixels differ from the paper colour. The street highlight and markers are hidden while measuring.
// The 25-inch map prints a field number in every field, so even rural squares normally have some ink.
export const BLANK_CELL_PX = 64;      // at proof size (1 CSS px), about 40-80 m on the ground
export const BLANK_INK_DIFF = 40;     // grey levels from the paper colour that count as ink
export const BLANK_CELL_INK = 0.004;  // a square with less ink than this share of its pixels is blank
export const BLANK_RETRY_AT = 0.3;    // blank share that triggers one re-render with the six-inch map only
export const BLANK_BLOCK_AT = 0.5;    // blank share that holds the proof (never emailed)
// Modern street maps (marked data-mapkind="modern": the "today" map, Then & Now's "Now"; action #109): open countryside
// on a grey-styled modern map can be mostly plain, so these are only held when essentially nothing is drawn (missing or
// empty tiles), and they never trigger the six-inch retry.
export const MODERN_BLOCK_AT = 0.95;

// Runs in the page: share of blank squares in a PNG (base64). Theme-agnostic (paper = the median grey).
export function blankShareInPage(b64, cell, inkDiff, cellInk) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas');
      c.width = img.naturalWidth; c.height = img.naturalHeight;
      const ctx = c.getContext('2d');
      ctx.drawImage(img, 0, 0);
      const { data, width, height } = ctx.getImageData(0, 0, c.width, c.height);
      const lum = new Uint8Array(width * height);
      const hist = new Uint32Array(256);
      for (let i = 0, j = 0; i < data.length; i += 4, j++) { const l = (data[i] * 299 + data[i + 1] * 587 + data[i + 2] * 114) / 1000 | 0; lum[j] = l; hist[l]++; }
      let acc = 0, paper = 0;
      for (; paper < 256; paper++) { acc += hist[paper]; if (acc >= lum.length / 2) break; }
      const m = 4; // skip the frame border
      let cells = 0, blank = 0;
      for (let y0 = m; y0 + cell / 2 <= height - m; y0 += cell) {
        for (let x0 = m; x0 + cell / 2 <= width - m; x0 += cell) {
          const x1 = Math.min(x0 + cell, width - m), y1 = Math.min(y0 + cell, height - m);
          let ink = 0;
          for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if (Math.abs(lum[y * width + x] - paper) > inkDiff) ink++;
          cells++;
          if (ink < cellInk * (x1 - x0) * (y1 - y0)) blank++;
        }
      }
      resolve(cells ? Math.round(blank / cells * 1000) / 1000 : 0);
    };
    img.onerror = () => resolve(null);
    img.src = 'data:image/png;base64,' + b64;
  });
}

// { maps: { hero: 0.12, ... }, max, cell_px, ink_diff, cell_ink, retry_at, block_at } or null if the page has no marked map.
export async function measureMaps(page) {
  try {
    const rects = await page.evaluate(() => [...document.querySelectorAll('[data-mapcheck]')].map((el) => {
      const r = el.getBoundingClientRect();
      return { name: el.dataset.mapcheck, kind: el.dataset.mapkind || 'historic', x: r.left, y: r.top, width: r.width, height: r.height };
    }));
    if (!rects.length) return null;
    await page.evaluate(() => document.querySelectorAll('[data-mapcheck] svg').forEach((s) => { s.dataset.vis = s.style.visibility; s.style.visibility = 'hidden'; }));
    const maps = {}, kinds = {};
    for (const r of rects) {
      kinds[r.name] = r.kind;
      const b64 = await page.screenshot({ type: 'png', encoding: 'base64', clip: { x: r.x, y: r.y, width: r.width, height: r.height } });
      maps[r.name] = await page.evaluate(blankShareInPage, b64, BLANK_CELL_PX, BLANK_INK_DIFF, BLANK_CELL_INK);
    }
    await page.evaluate(() => document.querySelectorAll('[data-mapcheck] svg').forEach((s) => { s.style.visibility = s.dataset.vis || ''; }));
    const vals = (kind) => Object.entries(maps).filter(([n, v]) => typeof v === 'number' && (kinds[n] === 'modern') === (kind === 'modern')).map(([, v]) => v);
    const hist = vals('historic'), modern = vals('modern');
    // max is the historic maps only (it drives the six-inch retry); modern_max the modern ones.
    return { maps, kinds, max: hist.length ? Math.max(...hist) : null, modern_max: modern.length ? Math.max(...modern) : null, modern_block_at: MODERN_BLOCK_AT, cell_px: BLANK_CELL_PX, ink_diff: BLANK_INK_DIFF, cell_ink: BLANK_CELL_INK, retry_at: BLANK_RETRY_AT, block_at: BLANK_BLOCK_AT };
  } catch (e) {
    return { maps: {}, max: null, error: String(e.message || e).slice(0, 200) };
  }
}

// The checks on a rendered print that need no model: tiles, story fit, blank maps, the home and street in frame.
// Every item returned holds the proof (workflow.js checkProof: not emailed, order set to needs_attention, or for an
// agency office preview the plain intro email without the print). Kept here so tests can run it (action #100/#109).
export function renderBlocks(rendered) {
  const blocking = [];
  const im = rendered.images || { broken: 0, total: 0 };
  if (im.broken > Math.max(2, im.total * 0.05)) blocking.push(`${im.broken} of ${im.total} map tiles failed to load`);
  if (rendered.osmFailed > rendered.osmCount * 0.2) blocking.push(`today's map: ${rendered.osmFailed} of ${rendered.osmCount} tiles failed`);
  if (rendered.fit && rendered.fit.story < 0.8) blocking.push('story text had to shrink a lot to fit');
  const bl = rendered.blank;
  if (bl && bl.maps) for (const [name, share] of Object.entries(bl.maps)) {
    if (typeof share !== 'number') continue;
    const modern = bl.kinds?.[name] === 'modern';
    const limit = modern ? (bl.modern_block_at ?? MODERN_BLOCK_AT) : (bl.block_at ?? BLANK_BLOCK_AT);
    if (share > limit) blocking.push(modern
      ? `modern map (${name}) blank: ${Math.round(share * 100)}% of it has nothing drawn (limit ${Math.round(limit * 100)}%)`
      : `historic map${name === 'hero' ? '' : ' (' + name + ')'} mostly blank: ${Math.round(share * 100)}% of it has no map detail (limit ${Math.round(limit * 100)}%)`);
  }
  if (rendered.frame && rendered.frame.house === false) blocking.push('the home is outside the main map');
  if (rendered.frame && rendered.frame.street === 0) blocking.push('none of the street outline is inside the main map');
  return blocking;
}
