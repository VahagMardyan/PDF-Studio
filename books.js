// E-book readers: EPUB, FB2 (FictionBook), MOBI/AZW/AZW3 (Kindle, without DRM) and CBZ (comics).
// Each returns { title, author, chapters: [{ id, node }], toc: [{ label, href, children }], getResource(key) }.
// Chapter nodes are unsanitized; docs.js sanitizes them. Pictures are marked with data-res="key" and
// resolved through getResource() after sanitizing.

const XLINK = 'http://www.w3.org/1999/xlink';
const all = (node, name) => (node ? [...node.getElementsByTagNameNS('*', name)] : []);
const first = (node, name) => (node ? node.getElementsByTagNameNS('*', name)[0] || null : null);
const kids = (node, name) => (node ? [...node.children].filter((c) => c.localName === name) : []);
const extOf = (p) => (/\.([^./]+)$/.exec(p || '') || [])[1]?.toLowerCase() || '';
const IMG_TYPES = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', svg: 'image/svg+xml', webp: 'image/webp', bmp: 'image/bmp' };
function sniffImage(b) {
  if (b[0] === 0xff && b[1] === 0xd8) return 'image/jpeg';
  if (b[0] === 0x89 && b[1] === 0x50) return 'image/png';
  if (b[0] === 0x47 && b[1] === 0x49) return 'image/gif';
  if (b[0] === 0x42 && b[1] === 0x4d) return 'image/bmp';
  if (b[0] === 0x52 && b[1] === 0x49 && b[8] === 0x57) return 'image/webp';
  return null;
}
function resolvePath(base, target) {
  if (target.startsWith('/')) return target.slice(1);
  const parts = base.split('/'); parts.pop();
  for (const seg of target.split('/')) { if (seg === '..') parts.pop(); else if (seg && seg !== '.') parts.push(seg); }
  return parts.join('/');
}
const safeDecode = (s) => { try { return decodeURIComponent(s); } catch { return s; } };
const htmlDoc = () => document.implementation.createHTMLDocument('');

// ------------------------------------------------------------------ EPUB
export async function readEpub(bytes, JSZip) {
  const zip = await JSZip.loadAsync(bytes);
  const text = async (p) => { const f = p && zip.file(p); return f ? f.async('string') : null; };
  const encXml = await text('META-INF/encryption.xml');
  if (encXml) {
    const uris = [...encXml.matchAll(/URI\s*=\s*"([^"]+)"/g)].map((m) => m[1]);
    if (uris.some((u) => !/\.(otf|ttf|woff2?)$/i.test(u))) throw new Error('This e-book is DRM-protected, so only the app of the store that sold it can open it.');
  }
  const container = await text('META-INF/container.xml');
  const opfPath = container && /full-path\s*=\s*"([^"]+)"/.exec(container)?.[1];
  if (!opfPath) throw new Error('This EPUB is damaged (its package file is missing).');
  const opf = new DOMParser().parseFromString(await text(opfPath) || '', 'application/xml');
  const manifest = new Map();
  for (const it of all(opf, 'item')) {
    manifest.set(it.getAttribute('id'), { href: resolvePath(opfPath, safeDecode(it.getAttribute('href') || '')), type: it.getAttribute('media-type') || '', props: it.getAttribute('properties') || '' });
  }
  const spineEl = first(opf, 'spine');
  const spine = all(opf, 'itemref').map((r) => manifest.get(r.getAttribute('idref'))).filter(Boolean);
  const title = first(opf, 'title')?.textContent.trim() || '';
  const author = all(opf, 'creator').map((c) => c.textContent.trim()).filter(Boolean).join(', ');
  const chapterOf = new Map(spine.map((it, i) => [it.href, i]));
  const anchor = (path, frag) => {
    const i = chapterOf.get(path);
    if (i == null) return null;
    return frag ? `c${i}-${frag}` : `ch-${i}`;
  };
  const doc = htmlDoc();
  const chapters = [];
  for (let i = 0; i < spine.length; i++) {
    const it = spine[i];
    const src = await text(it.href);
    if (src == null) continue;
    let d = new DOMParser().parseFromString(src, 'application/xhtml+xml');
    if (d.getElementsByTagName('parsererror').length) d = new DOMParser().parseFromString(src, 'text/html');
    const body = first(d, 'body');
    if (!body) continue;
    // move the chapter into an HTML document
    const wrap = doc.createElement('div');
    for (const n of [...body.childNodes]) wrap.append(doc.importNode(n, true));
    rewriteChapter(wrap, it.href, i, anchor);
    chapters.push({ id: `ch-${i}`, node: wrap });
  }
  // cover picture, if the first chapter doesn't already show it
  let coverItem = [...manifest.values()].find((m) => /\bcover-image\b/.test(m.props));
  if (!coverItem) {
    const coverId = all(opf, 'meta').find((m) => m.getAttribute('name') === 'cover')?.getAttribute('content');
    const c = coverId && manifest.get(coverId);
    if (c && /^image\//.test(c.type)) coverItem = c;
  }
  if (coverItem && chapters.length && !chapters[0].node.querySelector(`[data-res="${CSS.escape(coverItem.href)}"]`)) {
    const wrap = doc.createElement('div');
    const img = doc.createElement('img');
    img.setAttribute('data-res', coverItem.href);
    img.className = 'cover';
    img.alt = 'Cover';
    wrap.append(img);
    chapters.unshift({ id: 'cover', node: wrap });
  }
  // table of contents: EPUB 3 navigation document, else EPUB 2 NCX
  let toc = [];
  const nav = [...manifest.values()].find((m) => /\bnav\b/.test(m.props));
  if (nav) {
    const nd = new DOMParser().parseFromString(await text(nav.href) || '', 'application/xhtml+xml');
    const navs = all(nd, 'nav');
    const tocNav = navs.find((n) => /toc/.test(n.getAttribute('epub:type') || n.getAttributeNS('http://www.idpf.org/2007/ops', 'type') || '')) || navs[0];
    const walk = (ol) => kids(ol, 'li').map((li) => {
      const a = kids(li, 'a')[0] || kids(li, 'span')[0];
      const href = a?.getAttribute('href');
      let target = null;
      if (href) { const [p, f] = href.split('#'); target = anchor(p ? resolvePath(nav.href, safeDecode(p)) : nav.href, f); }
      return { label: (a?.textContent || '').trim().replace(/\s+/g, ' '), href: target && '#' + target, children: walk(kids(li, 'ol')[0]) };
    }).filter((e) => e.label);
    if (tocNav) toc = walk(kids(tocNav, 'ol')[0] || first(tocNav, 'ol'));
  }
  if (!toc.length) {
    const ncxItem = manifest.get(spineEl?.getAttribute('toc')) || [...manifest.values()].find((m) => m.type === 'application/x-dtbncx+xml');
    if (ncxItem) {
      const nd = new DOMParser().parseFromString(await text(ncxItem.href) || '', 'application/xml');
      const walk = (parent) => kids(parent, 'navPoint').map((np) => {
        const src = first(kids(np, 'content')[0], 'content') || kids(np, 'content')[0];
        const href = src?.getAttribute('src');
        let target = null;
        if (href) { const [p, f] = href.split('#'); target = anchor(resolvePath(ncxItem.href, safeDecode(p)), f); }
        return { label: (first(kids(np, 'navLabel')[0], 'text')?.textContent || '').trim(), href: target && '#' + target, children: walk(np) };
      }).filter((e) => e.label);
      toc = walk(first(nd, 'navMap'));
    }
  }
  const getResource = async (key) => {
    const f = zip.file(key);
    if (!f) return null;
    const data = await f.async('uint8array');
    return { data, type: IMG_TYPES[extOf(key)] || sniffImage(data) || 'application/octet-stream' };
  };
  return { title, author, chapters, toc, getResource };
}

function rewriteChapter(root, basePath, index, anchor) {
  for (const el of root.querySelectorAll('script, style, link, meta, title')) el.remove();
  // cover pages often wrap the picture in <svg><image/></svg>: turn that into a plain <img>
  for (const svg of root.querySelectorAll('svg')) {
    const image = svg.querySelector('image');
    if (!image) continue;
    const href = image.getAttributeNS(XLINK, 'href') || image.getAttribute('href') || image.getAttribute('xlink:href');
    if (!href) continue;
    const img = root.ownerDocument.createElement('img');
    img.setAttribute('src', href);
    svg.replaceWith(img);
  }
  for (const el of root.querySelectorAll('[id]')) el.id = `c${index}-${el.id}`;
  for (const img of root.querySelectorAll('img[src]')) {
    const src = img.getAttribute('src');
    if (/^(data|https?):/i.test(src)) continue;
    img.setAttribute('data-res', resolvePath(basePath, safeDecode(src.split('#')[0])));
    img.removeAttribute('src');
  }
  for (const a of root.querySelectorAll('a[href]')) {
    const href = a.getAttribute('href');
    if (/^[a-z][a-z0-9+.-]*:/i.test(href)) continue; // web link
    const [p, f] = href.split('#');
    const target = anchor(p ? resolvePath(basePath, safeDecode(p)) : basePath, f);
    if (target) a.setAttribute('href', '#' + target);
    else a.removeAttribute('href');
  }
}

// ------------------------------------------------------------------ FB2 (FictionBook)
export function readFb2(bytes) {
  const head = String.fromCharCode(...bytes.subarray(0, 200));
  const enc = /encoding\s*=\s*["']([\w-]+)["']/i.exec(head)?.[1] || 'utf-8';
  let text;
  try { text = new TextDecoder(enc).decode(bytes); } catch { text = new TextDecoder('utf-8').decode(bytes); }
  let src = new DOMParser().parseFromString(text, 'application/xml');
  if (src.getElementsByTagName('parsererror').length) src = new DOMParser().parseFromString(text, 'text/html');
  const binaries = new Map();
  for (const b of all(src, 'binary')) binaries.set(b.getAttribute('id'), { b64: b.textContent, type: b.getAttribute('content-type') });
  const info = first(src, 'title-info');
  const title = first(info, 'book-title')?.textContent.trim() || '';
  const author = all(info, 'author').map((a) => ['first-name', 'middle-name', 'last-name'].map((n) => first(a, n)?.textContent.trim()).filter(Boolean).join(' ')).filter(Boolean).join(', ');
  const doc = htmlDoc();
  const E = (tag, cls) => { const e = doc.createElement(tag); if (cls) e.className = cls; return e; };
  const hrefOf = (el) => el.getAttributeNS(XLINK, 'href') || el.getAttribute('l:href') || el.getAttribute('xlink:href') || el.getAttribute('href') || '';
  const toc = [];
  let sectionNo = 0;
  const convert = (node, depth, tocList) => {
    if (node.nodeType === 3) return doc.createTextNode(node.data);
    if (node.nodeType !== 1) return null;
    const name = node.localName;
    let out;
    const kidsInto = (target, d = depth, list = tocList) => { for (const c of node.childNodes) { const o = convert(c, d, list); if (o) target.append(o); } return target; };
    switch (name) {
      case 'section': {
        out = E('section', 'fb-section');
        out.id = 'fb-s-' + ++sectionNo;
        const t = kids(node, 'title')[0];
        const entry = t ? { label: t.textContent.trim().replace(/\s+/g, ' '), href: '#' + out.id, children: [] } : null;
        if (entry && depth <= 3) tocList.push(entry);
        for (const c of node.childNodes) { const o = convert(c, depth + 1, entry && depth <= 3 ? entry.children : tocList); if (o) out.append(o); }
        break;
      }
      case 'title': {
        out = E('h' + Math.min(depth + 1, 6), 'fb-title');
        const ps = kids(node, 'p');
        if (!ps.length) kidsInto(out);
        else ps.forEach((p, i) => { if (i) out.append(E('br')); for (const c of p.childNodes) { const o = convert(c, depth, tocList); if (o) out.append(o); } });
        break;
      }
      case 'subtitle': out = kidsInto(E('p', 'fb-subtitle')); break;
      case 'p': out = kidsInto(E('p')); break;
      case 'empty-line': out = E('p', 'fb-empty'); out.append(' '); break;
      case 'emphasis': out = kidsInto(E('em')); break;
      case 'strong': out = kidsInto(E('strong')); break;
      case 'strikethrough': out = kidsInto(E('s')); break;
      case 'sub': case 'sup': case 'code': out = kidsInto(E(name)); break;
      case 'a': {
        out = kidsInto(E('a'));
        const href = hrefOf(node);
        if (href.startsWith('#')) out.setAttribute('href', '#fb-' + href.slice(1));
        else if (/^https?:/i.test(href)) out.setAttribute('href', href);
        if (node.getAttribute('type') === 'note') { const sup = E('sup'); sup.append(out); out = sup; }
        break;
      }
      case 'image': {
        out = E('img', depth === 0 ? 'cover' : '');
        const href = hrefOf(node);
        if (href.startsWith('#')) out.setAttribute('data-res', href.slice(1));
        break;
      }
      case 'poem': out = kidsInto(E('div', 'fb-poem')); break;
      case 'stanza': out = kidsInto(E('div', 'fb-stanza')); break;
      case 'v': out = kidsInto(E('p', 'fb-verse')); break;
      case 'epigraph': out = kidsInto(E('blockquote', 'fb-epigraph')); break;
      case 'cite': out = kidsInto(E('blockquote')); break;
      case 'text-author': out = kidsInto(E('p', 'fb-author')); break;
      case 'table': case 'tr': case 'td': case 'th': out = kidsInto(E(name)); break;
      case 'binary': case 'description': return null;
      default: out = kidsInto(E('div'));
    }
    const id = node.getAttribute('id');
    if (id && !out.id) out.id = 'fb-' + id;
    return out;
  };
  const chapters = [];
  const coverImg = first(first(info, 'coverpage'), 'image');
  if (coverImg) {
    const wrap = E('div');
    const img = E('img', 'cover');
    const href = hrefOf(coverImg);
    if (href.startsWith('#')) img.setAttribute('data-res', href.slice(1));
    wrap.append(img);
    chapters.push({ id: 'cover', node: wrap });
  }
  all(src, 'body').forEach((b, i) => {
    const wrap = E('div');
    const isNotes = /notes|comments/i.test(b.getAttribute('name') || '');
    const list = isNotes ? [] : toc;
    for (const c of b.childNodes) { const o = convert(c, 1, list); if (o) wrap.append(o); }
    if (isNotes) toc.push({ label: b.getAttribute('name') === 'notes' ? 'Notes' : 'Comments', href: `#fb-body-${i}`, children: [] });
    chapters.push({ id: `fb-body-${i}`, node: wrap });
  });
  const getResource = async (key) => {
    const b = binaries.get(key);
    if (!b) return null;
    const bin = atob(b.b64.replace(/\s+/g, ''));
    const data = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) data[i] = bin.charCodeAt(i);
    return { data, type: b.type || sniffImage(data) || 'image/jpeg' };
  };
  return { title, author, chapters, toc, getResource };
}

// ------------------------------------------------------------------ MOBI / AZW / AZW3 / PRC (Kindle)
function palmdoc(src) {
  const out = [];
  for (let i = 0; i < src.length;) {
    const c = src[i++];
    if (c >= 1 && c <= 8) { for (let k = 0; k < c && i < src.length; k++) out.push(src[i++]); }
    else if (c < 0x80) out.push(c);
    else if (c >= 0xc0) { out.push(0x20, c ^ 0x80); }
    else {
      const m = ((c << 8) | src[i++]) & 0x3fff;
      const dist = m >> 3, len = (m & 7) + 3;
      const start = out.length - dist;
      for (let k = 0; k < len; k++) out.push(out[start + k]);
    }
  }
  return Uint8Array.from(out);
}
function trailingSize(rec, flags) {
  let size = 0;
  const entry = (end) => {
    let result = 0, shift = 0;
    for (let p = end - 1; p >= 0; p--) {
      const v = rec[p];
      result |= (v & 0x7f) << shift;
      shift += 7;
      if (v & 0x80 || shift >= 28 || p === 0) break;
    }
    return result;
  };
  for (let f = flags >> 1; f; f >>= 1) if (f & 1) size += entry(rec.length - size);
  if (flags & 1) size += (rec[rec.length - size - 1] & 3) + 1;
  return size;
}
const ascii = (b, s, e) => String.fromCharCode(...b.subarray(s, e));

export function readMobi(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const type = ascii(bytes, 60, 68);
  if (type !== 'BOOKMOBI' && type !== 'TEXtREAd') throw new Error('Not a Kindle/MOBI book.');
  const n = dv.getUint16(76);
  const offs = Array.from({ length: n }, (_, i) => dv.getUint32(78 + i * 8));
  const rec = (i) => bytes.subarray(offs[i], i + 1 < n ? offs[i + 1] : bytes.length);
  const header = (r) => {
    const d = new DataView(r.buffer, r.byteOffset, r.byteLength);
    const h = { compression: d.getUint16(0), textLength: d.getUint32(4), records: d.getUint16(8), encryption: d.getUint16(12), encoding: 1252, version: 0, firstImage: 0xffffffff, extraFlags: 0, exth: new Map(), name: '' };
    if (r.length > 20 && ascii(r, 16, 20) === 'MOBI') {
      const hl = d.getUint32(20);
      h.encoding = d.getUint32(28);
      h.version = d.getUint32(36);
      const nameOff = d.getUint32(84), nameLen = d.getUint32(88);
      if (nameOff + nameLen <= r.length) h.nameBytes = r.subarray(nameOff, nameOff + nameLen);
      h.firstImage = d.getUint32(108);
      if (hl >= 0xe4 && r.length > 0xf4) h.extraFlags = d.getUint16(0xf2);
      if (d.getUint32(128) & 0x40) {
        let p = 16 + hl;
        if (ascii(r, p, p + 4) === 'EXTH') {
          const count = d.getUint32(p + 8);
          p += 12;
          for (let k = 0; k < count && p + 8 <= r.length; k++) {
            const t = d.getUint32(p), len = d.getUint32(p + 4);
            h.exth.set(t, r.subarray(p + 8, p + len));
            p += len;
          }
        }
      }
    }
    return h;
  };
  const h0 = header(rec(0));
  if (h0.encryption) throw new Error('This Kindle book is DRM-protected, so only Amazon’s Kindle app can open it.');
  // combined files carry an old (MOBI 6) copy first, which reads most reliably; KF8-only books use their own text
  const decodeStr = (b, enc) => new TextDecoder(enc === 65001 ? 'utf-8' : 'windows-1252').decode(b);
  if (h0.compression === 17480) throw new Error('This Kindle book uses Amazon’s HUFF/CDIC compression, which isn’t supported. Convert it to EPUB (for example with the free Calibre app) to read it here.');
  const parts = [];
  for (let i = 1; i <= h0.records && i < n; i++) {
    let r = rec(i);
    r = r.subarray(0, r.length - trailingSize(r, h0.extraFlags));
    parts.push(h0.compression === 2 ? palmdoc(r) : r);
  }
  let total = 0;
  for (const p of parts) total += p.length;
  let raw = new Uint8Array(total);
  let o = 0;
  for (const p of parts) { raw.set(p, o); o += p.length; }
  if (h0.textLength && h0.textLength < raw.length) raw = raw.subarray(0, h0.textLength);
  const exthStr = (t) => (h0.exth.has(t) ? decodeStr(h0.exth.get(t), h0.encoding) : '');
  const title = exthStr(503) || (h0.nameBytes ? decodeStr(h0.nameBytes, h0.encoding) : '') || ascii(bytes, 0, 32).replace(/\0.*$/, '');
  const author = exthStr(100);
  const doc = htmlDoc();
  const toc = [];
  let html;
  if (type === 'TEXtREAd') {
    // plain PalmDOC text
    const txt = decodeStr(raw, 1252);
    html = txt.split(/\r?\n\s*\r?\n/).map((p) => '<p>' + p.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c])) + '</p>').join('');
  } else {
    // MOBI 6 links point at byte positions ("filepos"): drop anchors there before decoding
    const latin = decodeStr(raw, 1252);
    const positions = new Set();
    for (const m of latin.matchAll(/filepos\s*=\s*["']?0*(\d+)/gi)) positions.add(+m[1]);
    const sorted = [...positions].filter((p) => p <= raw.length).sort((a, b) => a - b);
    if (sorted.length) {
      const enc = new TextEncoder();
      const pieces = [];
      let last = 0;
      for (const p of sorted) { pieces.push(raw.subarray(last, p), enc.encode(`<a id="filepos${p}"></a>`)); last = p; }
      pieces.push(raw.subarray(last));
      const merged = new Uint8Array(pieces.reduce((s, p) => s + p.length, 0));
      let q = 0;
      for (const p of pieces) { merged.set(p, q); q += p.length; }
      raw = merged;
    }
    html = decodeStr(raw, h0.encoding)
      .replace(/<mbp:pagebreak\s*\/?>/gi, '<div class="pagebreak"></div>')
      .replace(/<a([^>]*?)\sfilepos\s*=\s*["']?0*(\d+)["']?/gi, '<a$1 href="#filepos$2"')
      .replace(/\srecindex\s*=\s*["']?(\d+)["']?/gi, (m, k) => ` data-res="rec${parseInt(k, 10)}"`)
      .replace(/src\s*=\s*["']kindle:embed:([0-9A-V]+)[^"']*["']/gi, (m, k) => `data-res="rec${parseInt(k, 32)}"`)
      .replace(/href\s*=\s*["']kindle:[^"']*["']/gi, '');
    const guideToc = /<reference[^>]*type\s*=\s*["']toc["'][^>]*filepos\s*=\s*["']?0*(\d+)/i.exec(latin);
    if (guideToc) toc.push({ label: 'Table of contents (in the book)', href: '#filepos' + guideToc[1], children: [] });
  }
  const parsed = new DOMParser().parseFromString(html, 'text/html');
  const wrap = doc.createElement('div');
  for (const c of [...parsed.body.childNodes]) wrap.append(doc.importNode(c, true));
  for (const el of wrap.querySelectorAll('script, style, link, meta, title, guide')) el.remove();
  const firstImage = h0.firstImage;
  const getResource = async (key) => {
    const k = /^rec(\d+)$/.exec(key);
    if (!k || firstImage === 0xffffffff) return null;
    const idx = firstImage + +k[1] - 1;
    if (idx >= n) return null;
    const data = rec(idx);
    const type = sniffImage(data);
    return type ? { data, type } : null;
  };
  return { title, author, chapters: [{ id: 'book', node: wrap }], toc, getResource };
}

// ------------------------------------------------------------------ CBZ (comic book: a zip of pictures)
export async function readCbz(zip, name) {
  const files = Object.values(zip.files)
    .filter((f) => !f.dir && IMG_TYPES[extOf(f.name)] && !/(^|\/)(__MACOSX|\.)/.test(f.name))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
  if (!files.length) throw new Error('No pictures found in this comic book.');
  const doc = htmlDoc();
  const wrap = doc.createElement('div');
  wrap.className = 'comic';
  for (const f of files) {
    const img = doc.createElement('img');
    img.setAttribute('data-res', f.name);
    img.className = 'comic-page';
    wrap.append(img);
  }
  const getResource = async (key) => {
    const f = zip.file(key);
    if (!f) return null;
    const data = await f.async('uint8array');
    return { data, type: IMG_TYPES[extOf(key)] || sniffImage(data) };
  };
  return { title: name.replace(/\.[^.]+$/, ''), author: '', chapters: [{ id: 'comic', node: wrap }], toc: [], getResource };
}
