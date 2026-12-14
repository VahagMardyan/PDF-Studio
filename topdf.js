// Turns laid-out HTML into a real PDF. The browser does the layout (fonts, wrapping, tables), then every
// word, background, border and picture is copied into the PDF at the position the browser chose.
// Text is drawn with the embedded DejaVu fonts (Latin, Cyrillic, Armenian), so it stays searchable.

const ASC = 0.928, DESC = 0.236; // DejaVu ascent/descent (all three faces)
const A4 = [595.28, 841.89];
const MARGIN = 40;

let fontBytes = null;
async function loadFonts() {
  if (!fontBytes) {
    const get = async (f) => new Uint8Array(await (await fetch('vendor/' + f)).arrayBuffer());
    fontBytes = { regular: await get('text-font.ttf'), bold: await get('text-font-bold.ttf'), mono: await get('text-font-mono.ttf') };
  }
  await Promise.all(["11px 'Studio Sans'", "bold 11px 'Studio Sans'", "11px 'Studio Mono'"].map((f) => document.fonts?.load(f)));
  return fontBytes;
}

function parseColor(c) {
  const m = /rgba?\(([^)]+)\)/.exec(c || '');
  if (!m) return null;
  const [r, g, b, a = 1] = m[1].split(/[ ,/]+/).filter(Boolean).map(Number);
  if (a === 0) return null;
  return { r: r / 255, g: g / 255, b: b / 255, a };
}

// Everything visible inside `root`, in coordinates relative to `origin` (CSS px).
function collect(root, origin) {
  const texts = [], rects = [], lines = [], images = [], breaks = [];
  const rel = (r) => ({ left: r.left - origin.left, top: r.top - origin.top, right: r.right - origin.left, bottom: r.bottom - origin.top });
  const styleCache = new Map();
  const styleOf = (el) => {
    if (!styleCache.has(el)) styleCache.set(el, getComputedStyle(el));
    return styleCache.get(el);
  };
  for (const el of root.querySelectorAll('*')) {
    if (el.classList.contains('pdf-break')) { breaks.push(rel(el.getBoundingClientRect()).top); continue; }
    const cs = styleOf(el);
    if (cs.display === 'none' || cs.visibility === 'hidden') continue;
    const r = rel(el.getBoundingClientRect());
    if (r.right - r.left <= 0 || r.bottom - r.top <= 0) continue;
    const bg = parseColor(cs.backgroundColor);
    if (bg) rects.push({ ...r, color: bg, round: parseFloat(cs.borderTopLeftRadius) >= (r.right - r.left) / 2 - 1 && cs.borderTopLeftRadius.endsWith('%') });
    for (const side of ['Top', 'Right', 'Bottom', 'Left']) {
      const w = parseFloat(cs[`border${side}Width`]);
      if (!w || cs[`border${side}Style`] === 'none' || cs[`border${side}Style`] === 'hidden') continue;
      const color = parseColor(cs[`border${side}Color`]);
      if (!color) continue;
      const h = w / 2;
      if (side === 'Top') lines.push({ x1: r.left, y1: r.top + h, x2: r.right, y2: r.top + h, w, color });
      if (side === 'Bottom') lines.push({ x1: r.left, y1: r.bottom - h, x2: r.right, y2: r.bottom - h, w, color });
      if (side === 'Left') lines.push({ x1: r.left + h, y1: r.top, x2: r.left + h, y2: r.bottom, w, color });
      if (side === 'Right') lines.push({ x1: r.right - h, y1: r.top, x2: r.right - h, y2: r.bottom, w, color });
    }
    if (el.tagName === 'IMG' && el.complete && el.naturalWidth) images.push({ ...r, src: el.currentSrc || el.src, el });
    const bgImg = /url\("?([^")]+)"?\)/.exec(cs.backgroundImage || '');
    if (bgImg) images.push({ ...r, src: bgImg[1] });
  }
  // words
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (!/\S/.test(n.data)) continue;
    const parent = n.parentElement;
    const cs = styleOf(parent);
    if (cs.visibility === 'hidden') continue;
    const style = {
      size: parseFloat(cs.fontSize),
      bold: parseInt(cs.fontWeight, 10) >= 600,
      italic: cs.fontStyle !== 'normal',
      mono: /Studio Mono|mono/i.test(cs.fontFamily),
      color: parseColor(cs.color) || { r: 0, g: 0, b: 0, a: 1 },
      underline: /underline/.test(cs.textDecorationLine),
    };
    for (const m of n.data.matchAll(/\S+/g)) {
      range.setStart(n, m.index);
      range.setEnd(n, m.index + m[0].length);
      const rs = range.getClientRects();
      if (!rs.length) continue;
      if (rs.length === 1) { texts.push({ text: m[0], ...rel(rs[0]), style }); continue; }
      // the word was broken across lines: place it character by character
      let seg = '', segRect = null;
      for (let i = 0; i < m[0].length; i++) {
        range.setStart(n, m.index + i);
        range.setEnd(n, m.index + i + 1);
        const cr = range.getClientRects()[0];
        if (!cr) continue;
        const r = rel(cr);
        if (segRect && Math.abs(r.top - segRect.top) < 1) { seg += m[0][i]; segRect.right = r.right; }
        else { if (seg) texts.push({ text: seg, ...segRect, style }); seg = m[0][i]; segRect = { ...r }; }
      }
      if (seg) texts.push({ text: seg, ...segRect, style });
    }
  }
  return { texts, rects, lines, images, breaks };
}

async function imageBytes(src, el) {
  try {
    const buf = new Uint8Array(await (await fetch(src)).arrayBuffer());
    if (buf[0] === 0x89 && buf[1] === 0x50) return { kind: 'png', buf };
    if (buf[0] === 0xff && buf[1] === 0xd8) return { kind: 'jpg', buf };
    // other formats (gif, webp, svg, bmp): re-encode through a canvas
    const img = el || new Image();
    if (!el) { img.src = src; await img.decode(); }
    const c = document.createElement('canvas');
    c.width = img.naturalWidth; c.height = img.naturalHeight;
    c.getContext('2d').drawImage(img, 0, 0);
    const blob = await new Promise((res) => c.toBlob(res, 'image/png'));
    return { kind: 'png', buf: new Uint8Array(await blob.arrayBuffer()) };
  } catch { return null; }
}

async function makeDoc(title) {
  const { PDFDocument } = window.PDFLib;
  const out = await PDFDocument.create();
  out.registerFontkit(window.fontkit);
  const fb = await loadFonts();
  const fonts = {
    regular: await out.embedFont(fb.regular, { subset: true }),
    bold: await out.embedFont(fb.bold, { subset: true }),
    mono: await out.embedFont(fb.mono, { subset: true }),
  };
  for (const f of Object.values(fonts)) f.__chars = new Set(f.getCharacterSet());
  out.setTitle(title);
  out.setProducer('PDF Studio');
  out.setCreator('PDF Studio');
  return { out, fonts, imgCache: new Map() };
}

// Draw collected items on `page`. `map(x, y)` converts CSS px to PDF points (y measured from the top).
async function drawItems(ctx, page, items, s, map, clip) {
  const { rgb, degrees } = window.PDFLib;
  const H = page.getHeight();
  const col = (c) => rgb(c.r, c.g, c.b);
  const inClip = (top, bottom) => !clip || (bottom > clip.top && top < clip.bottom);
  const cy = (y) => (clip ? Math.min(Math.max(y, clip.top), clip.bottom) : y);
  for (const r of items.rects) {
    if (!inClip(r.top, r.bottom)) continue;
    const [x, yTop] = map(r.left, cy(r.top));
    const [, yBot] = map(r.left, cy(r.bottom));
    const w = (r.right - r.left) * s, hgt = yBot - yTop;
    if (r.round) page.drawEllipse({ x: x + w / 2, y: H - yTop - hgt / 2, xScale: w / 2, yScale: hgt / 2, color: col(r.color), opacity: r.color.a });
    else page.drawRectangle({ x, y: H - yBot, width: w, height: hgt, color: col(r.color), opacity: r.color.a });
  }
  for (const im of items.images) {
    if (!inClip(im.top, im.top + 1)) continue;
    if (!ctx.imgCache.has(im.src)) {
      const data = await imageBytes(im.src, im.el);
      ctx.imgCache.set(im.src, data && (data.kind === 'png' ? await ctx.out.embedPng(data.buf) : await ctx.out.embedJpg(data.buf)));
    }
    const img = ctx.imgCache.get(im.src);
    if (!img) continue;
    const [x, yTop] = map(im.left, im.top);
    const w = (im.right - im.left) * s, hgt = (im.bottom - im.top) * s;
    page.drawImage(img, { x, y: H - yTop - hgt, width: w, height: hgt });
  }
  for (const l of items.lines) {
    if (!inClip(Math.min(l.y1, l.y2), Math.max(l.y1, l.y2))) continue;
    const [x1, y1] = map(l.x1, cy(l.y1)), [x2, y2] = map(l.x2, cy(l.y2));
    page.drawLine({ start: { x: x1, y: H - y1 }, end: { x: x2, y: H - y2 }, thickness: Math.max(0.25, l.w * s), color: col(l.color), opacity: l.color.a });
  }
  for (const t of items.texts) {
    if (!inClip(t.top, t.top + 0.5)) continue;
    const st = t.style;
    const font = st.mono ? ctx.fonts.mono : st.bold ? ctx.fonts.bold : ctx.fonts.regular;
    const text = [...t.text].map((ch) => (font.__chars.has(ch.codePointAt(0)) ? ch : '?')).join('');
    const size = st.size * s;
    const [x, yb] = map(t.left, t.bottom - DESC * st.size);
    page.drawText(text, { x, y: H - yb, size, font, color: col(st.color), opacity: st.color.a, ySkew: st.italic ? degrees(0) : undefined, xSkew: st.italic ? degrees(12) : undefined });
    if (st.underline) {
      const w = (t.right - t.left) * s;
      page.drawLine({ start: { x, y: H - yb - size * 0.12 }, end: { x: x + w, y: H - yb - size * 0.12 }, thickness: Math.max(0.4, size * 0.05), color: col(st.color) });
    }
  }
  return ASC; // (keeps the constant referenced for readers of the baseline maths)
}

/**
 * Flowing document (text, tables, Word, Markdown…): laid out at A4 width (landscape if it's wide) and
 * split into pages between lines. Elements with class "pdf-break" force a new page.
 */
export async function flowToPdf(box, title, onProgress) {
  const ctx = await makeDoc(title);
  const host = document.createElement('div');
  host.className = 'pdf-export-host';
  host.append(box);
  document.body.append(host);
  try {
    let [pw, ph] = A4;
    box.style.width = pw - 2 * MARGIN + 'px';
    // pictures must be loaded before layout (lazy ones never load off-screen)
    const imgs = [...box.querySelectorAll('img')];
    imgs.forEach((i) => { i.loading = 'eager'; });
    onProgress?.('Loading pictures…');
    await Promise.all(imgs.map((i) => (i.complete ? null : i.decode().catch(() => {}))));
    await new Promise(requestAnimationFrame);
    const manyColumns = [...box.querySelectorAll('table.grid tr:first-child')].some((tr) => tr.children.length > 7);
    if (manyColumns || box.scrollWidth > (pw - 2 * MARGIN) * 1.1) { [pw, ph] = [A4[1], A4[0]]; box.style.width = pw - 2 * MARGIN + 'px'; }
    await new Promise(requestAnimationFrame);
    const s = Math.min(1, (pw - 2 * MARGIN) / box.scrollWidth); // shrink very wide tables to fit
    const pageH = (ph - 2 * MARGIN - 14) / s; // usable height in CSS px (14pt kept for the page number)
    onProgress?.('Laying out…');
    const items = collect(box, box.getBoundingClientRect());
    // page breaks: never split a line or a picture if it can move to the next page
    const blocks = [...items.texts.map((t) => [t.top, t.bottom]), ...items.images.map((i) => [i.top, i.bottom])].sort((a, b) => a[0] - b[0]);
    const forced = [...items.breaks].sort((a, b) => a - b);
    const starts = [0];
    let fi = 0;
    for (const [top, bottom] of blocks) {
      let start = starts[starts.length - 1];
      while (fi < forced.length && forced[fi] <= top) { if (forced[fi] > start) { starts.push(forced[fi]); start = forced[fi]; } fi++; }
      while (bottom - start > pageH) {
        start = top > start ? top : start + pageH;
        starts.push(start);
      }
    }
    const total = starts.length;
    const { rgb } = window.PDFLib;
    for (let i = 0; i < total; i++) {
      onProgress?.(`Page ${i + 1} of ${total}…`);
      const page = ctx.out.addPage([pw, ph]);
      const top = starts[i], bottom = i + 1 < total ? starts[i + 1] : Infinity;
      const pick = (arr, key) => arr.filter((o) => o[key] >= top - 0.5 && o[key] < bottom - 0.5);
      const pageItems = {
        texts: pick(items.texts, 'top'),
        images: pick(items.images, 'top'),
        rects: items.rects.filter((r) => r.bottom > top && r.top < bottom),
        lines: items.lines.filter((l) => Math.max(l.y1, l.y2) > top && Math.min(l.y1, l.y2) < bottom),
      };
      await drawItems(ctx, page, pageItems, s, (x, y) => [MARGIN + x * s, MARGIN + (y - top) * s], { top, bottom: Math.min(bottom, top + pageH) });
      if (total > 1) {
        const label = `${i + 1} / ${total}`;
        const size = 8;
        page.drawText(label, { x: pw / 2 - ctx.fonts.regular.widthOfTextAtSize(label, size) / 2, y: MARGIN / 2, size, font: ctx.fonts.regular, color: rgb(0.5, 0.5, 0.5) });
      }
    }
    return await ctx.out.save();
  } finally {
    host.remove();
  }
}

/** Slides: one page per slide, the size of the slide. */
export async function slidesToPdf(slides, widthPt, heightPt, title, onProgress) {
  const ctx = await makeDoc(title);
  const host = document.createElement('div');
  host.className = 'pdf-export-host';
  const box = document.createElement('div');
  box.className = 'pdf-export';
  box.style.width = widthPt + 'px';
  for (const s of slides) box.append(s);
  host.append(box);
  document.body.append(host);
  try {
    await new Promise(requestAnimationFrame);
    const { rgb } = window.PDFLib;
    for (let i = 0; i < slides.length; i++) {
      onProgress?.(`Slide ${i + 1} of ${slides.length}…`);
      const el = slides[i];
      const r = el.getBoundingClientRect();
      const s = widthPt / r.width;
      const page = ctx.out.addPage([widthPt, heightPt]);
      const bg = parseColor(getComputedStyle(el).backgroundColor);
      if (bg) page.drawRectangle({ x: 0, y: 0, width: widthPt, height: heightPt, color: rgb(bg.r, bg.g, bg.b) });
      await drawItems(ctx, page, collect(el, r), s, (x, y) => [x * s, y * s], null);
    }
    return await ctx.out.save();
  } finally {
    host.remove();
  }
}
