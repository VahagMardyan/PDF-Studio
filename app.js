// PDF Studio: an offline PDF reader/editor. pdf.js renders pages, pdf-lib writes the edited file.
import * as pdfjsLib from './vendor/pdf.min.mjs';
import { createDocs, detectKind, loadScript } from './docs.js';
const TEXT_FONT = "'Studio Sans', Helvetica, Arial, sans-serif"; // Latin + Cyrillic + Armenian (vendor/text-font.ttf)

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL('./vendor/pdf.worker.min.mjs', import.meta.url).href;
const PDFLib = window.PDFLib;
// Present when running inside the Android app (see android/ folder): native file pickers & sharing.
const Native = window.AndroidBridge || null;

const $ = (id) => document.getElementById(id);
const SVGNS = 'http://www.w3.org/2000/svg';
const ZOOMS = [0.25, 0.33, 0.5, 0.67, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5];
const TEXT_SIZES = [8, 10, 12, 14, 16, 18, 20, 24, 28, 36, 48, 72];
const STROKE_SIZES = [1, 2, 3, 4, 6, 8, 12, 16];

// ---------- state ----------
const S = {
  sources: [],      // { bytes: Uint8Array, doc: PDFDocumentProxy, name, pages: PDFPageProxy[] }
  pages: [],        // { id, src, idx, rot, annots: [] }  (rot = rotation added on top of the page's own)
  scale: 1,
  tool: 'select',
  color: '#d32f2f',
  textSize: 16,
  strokeWidth: 2,
  undo: [], redo: [],
  selected: null,   // { pageId, annotId }
  fileName: 'document.pdf',
  fileHandle: null,
  dirty: false,
  current: 0,
  signature: null,  // { dataUrl, w, h }
  search: { q: '', lastPage: -1 },
};
let nextId = 1;
const uid = () => nextId++;
const views = new Map();  // pageId -> { div, canvas, textDiv, svg, vp, key, task }

// ---------- helpers ----------
let statusTimer;
function toast(msg, ms = 2500) {
  const el = $('status');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(statusTimer);
  statusTimer = setTimeout(() => el.classList.remove('show'), ms);
}
function hexToRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return PDFLib.rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
}
const pageById = (id) => S.pages.find((p) => p.id === id);
const srcPage = (p) => S.sources[p.src].pages[p.idx];
const totalRot = (p) => (srcPage(p).rotate + p.rot) % 360;
function viewportFor(p, scale = S.scale) {
  return srcPage(p).getViewport({ scale, rotation: totalRot(p) });
}
function setDirty(v = true) {
  S.dirty = v;
  document.title = (v ? '• ' : '') + S.fileName + ' – PDF Studio';
}

// ---------- other file types (text, code, CSV, JSON, HTML, Markdown, Word, Excel, PowerPoint) ----------
let mode = 'pdf';
let docHandle = null;
const docs = createDocs({
  toast: (...a) => toast(...a),
  onDirtyChange: (d) => { document.title = (d ? '• ' : '') + docs.name + ' – PDF Studio'; updateButtons(); },
  onConvert: () => convertToPdf(),
});
// Convert the open document to a PDF and open it, ready to annotate, sign and save.
async function convertToPdf() {
  if (docs.dirty && !confirm('The PDF will include your unsaved edits, but the edits to the original file will be lost unless you save it first. Continue?')) return;
  const name = docs.name.replace(/\.[^.]+$/, '') + '.pdf';
  try {
    toast('Converting to PDF…', 60000);
    const bytes = await docs.exportPdf((msg) => toast(msg, 60000));
    if (!(await openFile(new File([bytes], name, { type: 'application/pdf' }), null, true))) return;
    Native?.opened(''); // forget the source file, so Save never overwrites it with the PDF
    setDirty(true); // not saved anywhere yet: Save asks where to put it
    toast(`Converted to ${name}. Annotate it, then Save to keep it.`, 5000);
  } catch (e) {
    console.error(e);
    toast('Conversion failed: ' + e.message, 6000);
  }
}
function setMode(m) {
  mode = m;
  document.body.dataset.mode = m;
  updateZoomLabel();
  updateButtons();
}
const anyDirty = () => S.dirty || docs.dirty;
function closePdf() {
  for (const s of S.sources) s.doc.destroy();
  S.sources = []; S.pages = []; S.undo = []; S.redo = []; S.selected = null;
  rebuild();
  buildContents();
  S.dirty = false;
}
async function openAny(file, handle = null) {
  if (anyDirty() && !confirm('Discard unsaved changes to the current document?')) return false;
  let bytes;
  try { bytes = new Uint8Array(await file.arrayBuffer()); } catch (e) { toast('Could not read file: ' + e.message, 5000); return false; }
  const kind = detectKind(file.name, bytes);
  if (kind === 'pdf') { S.dirty = false; docs.close(); return openFile(file, handle, true); }
  if (kind === 'binary') { toast(`"${file.name}" is not a text file, so it can't be shown.`, 5000); return false; }
  if (kind === 'unsupported') {
    const why = /\.(doc|xls|ppt)$/i.test(file.name)
      ? 'uses an old Office format (.doc/.xls/.ppt) that isn\'t supported. Save it as .docx/.xlsx/.pptx first.'
      : 'is in a format that isn\'t supported (or the file is damaged).';
    toast(`"${file.name}" ${why}`, 7000);
    return false;
  }
  try {
    toast('Opening ' + file.name + '…', 10000);
    closePdf();
    setMode('doc');
    await docs.open(file, bytes, kind);
    docHandle = handle;
    showChrome(); // a newly opened file starts with the toolbar showing
    document.title = docs.name + ' – PDF Studio';
    toast(docs.resumed ? 'Continuing where you left off' : file.name);
    updateButtons();
    return true;
  } catch (e) {
    console.error(e);
    docs.close();
    setMode('pdf');
    $('empty').hidden = false;
    toast('Could not open file: ' + e.message, 6000);
    return false;
  }
}

// ---------- undo / redo ----------
const snapshot = () => JSON.stringify(S.pages);
function pushUndo() {
  S.undo.push(snapshot());
  if (S.undo.length > 100) S.undo.shift();
  S.redo = [];
  setDirty();
  updateButtons();
}
function restore(snap) {
  S.pages = JSON.parse(snap);
  S.selected = null;
  rebuild();
  setDirty();
}
function undo() {
  if (!S.undo.length) return;
  S.redo.push(snapshot());
  restore(S.undo.pop());
  updateButtons();
}
function redo() {
  if (!S.redo.length) return;
  S.undo.push(snapshot());
  restore(S.redo.pop());
  updateButtons();
}

// ---------- loading ----------
async function loadSource(bytes, name) {
  let password;
  for (;;) {
    try {
      const doc = await pdfjsLib.getDocument({ data: bytes.slice(), password }).promise;
      const pages = [];
      for (let i = 1; i <= doc.numPages; i++) pages.push(await doc.getPage(i));
      S.sources.push({ bytes, doc, name, pages, encrypted: !!password });
      return S.sources.length - 1;
    } catch (e) {
      if (e?.name === 'PasswordException') {
        password = prompt(password === undefined ? `"${name}" is password-protected. Enter password:` : 'Wrong password. Try again:');
        if (password === null) throw new Error('Password required');
        continue;
      }
      throw e;
    }
  }
}

async function openFile(file, handle = null, confirmed = false) {
  if (!confirmed && anyDirty() && !confirm('Discard unsaved changes to the current document?')) return false;
  try {
    toast('Opening ' + file.name + '…', 10000);
    const bytes = new Uint8Array(await file.arrayBuffer());
    for (const s of S.sources) s.doc.destroy();
    S.sources = [];
    S.pages = [];
    S.undo = []; S.redo = [];
    S.selected = null;
    const si = await loadSource(bytes, file.name);
    S.pages = S.sources[si].pages.map((_, idx) => ({ id: uid(), src: si, idx, rot: 0, annots: [] }));
    S.fileName = file.name || 'document.pdf';
    S.fileHandle = handle;
    docs.close();
    setMode('pdf');
    showChrome(); // a newly opened file starts with the toolbar showing
    S.current = 0;
    $('empty').hidden = true;
    fitWidth(false);
    rebuild();
    setDirty(false);
    $('viewer').scrollTop = 0;
    buildContents();
    toast(`${file.name} — ${S.pages.length} page${S.pages.length === 1 ? '' : 's'}`);
    updateButtons();
    return true;
  } catch (e) {
    console.error(e);
    toast('Could not open file: ' + e.message, 5000);
  }
  updateButtons();
  return false;
}

async function appendFiles(files) {
  try {
    pushUndo();
    for (const file of files) {
      const si = await loadSource(new Uint8Array(await file.arrayBuffer()), file.name);
      for (let idx = 0; idx < S.sources[si].pages.length; idx++) {
        S.pages.push({ id: uid(), src: si, idx, rot: 0, annots: [] });
      }
    }
    rebuild();
    buildContents();
    toast(`Added ${files.length} file(s). Now ${S.pages.length} pages.`);
  } catch (e) {
    S.undo.pop();
    toast('Could not add file: ' + e.message, 5000);
  }
}

async function insertBlank() {
  const ref = S.pages[S.current];
  let w = 595.28, h = 841.89; // A4
  if (ref) { const vp = viewportFor(ref, 1); w = vp.width; h = vp.height; }
  const doc = await PDFLib.PDFDocument.create();
  doc.addPage([w, h]);
  const si = await loadSource(await doc.save(), 'blank');
  pushUndo();
  S.pages.splice(S.current + 1, 0, { id: uid(), src: si, idx: 0, rot: 0, annots: [] });
  rebuild();
  goToPage(S.current + 1);
}

// ---------- viewer ----------
const io = new IntersectionObserver((entries) => {
  for (const en of entries) {
    const id = +en.target.dataset.id;
    const p = pageById(id);
    if (!p) continue;
    if (en.isIntersecting) renderPage(p);
    else releasePage(id);
  }
}, { root: $('viewer'), rootMargin: '800px 0px' });

function rebuild() {
  const container = $('pages');
  io.disconnect();
  for (const v of views.values()) v.task?.cancel();
  views.clear();
  container.textContent = '';
  for (const p of S.pages) {
    const vp = viewportFor(p);
    const div = document.createElement('div');
    div.className = 'page';
    div.dataset.id = p.id;
    div.style.width = Math.floor(vp.width) + 'px';
    div.style.height = Math.floor(vp.height) + 'px';
    div.style.setProperty('--scale-factor', S.scale);
    const canvas = document.createElement('canvas');
    canvas.className = 'render';
    const textDiv = document.createElement('div');
    textDiv.className = 'textLayer';
    const svg = document.createElementNS(SVGNS, 'svg');
    svg.classList.add('overlay');
    const linkDiv = document.createElement('div');
    linkDiv.className = 'linkLayer';
    div.append(canvas, textDiv, linkDiv, svg);
    container.append(div);
    const v = { div, canvas, textDiv, linkDiv, svg, vp, key: null, task: null };
    views.set(p.id, v);
    attachOverlayHandlers(p.id, svg);
    drawOverlay(p);
    io.observe(div);
  }
  $('pageCount').textContent = '/ ' + S.pages.length;
  $('pageNum').max = S.pages.length;
  S.current = Math.min(S.current, Math.max(0, S.pages.length - 1));
  buildThumbs();
  updateZoomLabel();
  updateButtons();
  if (!S.pages.length && S.sources.length) $('empty').hidden = false;
}

async function renderPage(p) {
  const v = views.get(p.id);
  if (!v) return;
  const key = S.scale + ':' + totalRot(p);
  if (v.key === key) return;
  v.key = key;
  v.task?.cancel();
  const vp = v.vp;
  const ratio = Math.min(window.devicePixelRatio || 1, 2.5);
  // cap canvas size so phones don't run out of memory
  const maxPixels = 16e6;
  let outScale = ratio;
  if (vp.width * vp.height * ratio * ratio > maxPixels) outScale = Math.sqrt(maxPixels / (vp.width * vp.height));
  const canvas = document.createElement('canvas');
  canvas.className = 'render';
  canvas.width = Math.floor(vp.width * outScale);
  canvas.height = Math.floor(vp.height * outScale);
  const page = srcPage(p);
  const task = page.render({
    canvasContext: canvas.getContext('2d'),
    viewport: vp,
    transform: outScale !== 1 ? [outScale, 0, 0, outScale, 0, 0] : null,
  });
  v.task = task;
  try {
    await task.promise;
  } catch (e) {
    if (e?.name !== 'RenderingCancelledException') console.error(e);
    return;
  }
  if (views.get(p.id) !== v || v.key !== key) return;
  v.canvas.replaceWith(canvas);
  v.canvas = canvas;
  v.task = null;
  // selectable text
  v.textDiv.textContent = '';
  try {
    const tl = new pdfjsLib.TextLayer({ textContentSource: page.streamTextContent(), container: v.textDiv, viewport: vp });
    await tl.render();
    markSearchHits(v.textDiv);
  } catch (e) { /* text layer is optional */ }
  renderLinks(p, v);
}

// Clickable links printed on the page: internal ones jump to their target, web links open in the browser.
async function renderLinks(p, v) {
  v.linkDiv.textContent = '';
  let annots;
  try { annots = await srcPage(p).getAnnotations({ intent: 'display' }); } catch { return; }
  if (views.get(p.id) !== v) return;
  for (const a of annots) {
    if (a.subtype !== 'Link' || (!a.dest && !a.url)) continue;
    const [x1, y1, x2, y2] = v.vp.convertToViewportRectangle(a.rect);
    const link = document.createElement('a');
    link.style.left = Math.min(x1, x2) + 'px';
    link.style.top = Math.min(y1, y2) + 'px';
    link.style.width = Math.abs(x2 - x1) + 'px';
    link.style.height = Math.abs(y2 - y1) + 'px';
    if (a.url) {
      link.href = a.url;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.title = a.url;
    } else {
      link.href = '#';
      link.onclick = (e) => { e.preventDefault(); goToDest(p.src, a.dest); };
    }
    v.linkDiv.append(link);
  }
}

// ---------- table of contents (PDF outline) & internal destinations ----------
async function resolveDest(si, dest) {
  const doc = S.sources[si].doc;
  try {
    const explicit = typeof dest === 'string' ? await doc.getDestination(dest) : dest;
    if (!Array.isArray(explicit) || !explicit.length) return null;
    const ref = explicit[0];
    const pageIndex = ref && typeof ref === 'object' ? await doc.getPageIndex(ref) : Number.isInteger(ref) ? ref : null;
    if (pageIndex == null) return null;
    return { pageIndex, kind: explicit[1]?.name || 'Fit', args: explicit.slice(2) };
  } catch { return null; }
}
const navHistory = [];
async function goToDest(si, dest) {
  const r = await resolveDest(si, dest);
  if (!r) { toast('This link has no valid target'); return; }
  const i = S.pages.findIndex((p) => p.src === si && p.idx === r.pageIndex);
  if (i < 0) { toast('That page was removed from this document'); return; }
  navHistory.push($('viewer').scrollTop);
  showBackChip();
  goToPage(i);
  // land on the exact spot for "XYZ left top" / "FitH top" destinations
  let x = null, y = null;
  if (r.kind === 'XYZ') { x = r.args[0]; y = r.args[1]; }
  else if (r.kind === 'FitH' || r.kind === 'FitBH') y = r.args[0];
  else if (r.kind === 'FitR') { x = r.args[0]; y = r.args[3]; }
  if (typeof y === 'number') {
    const v = views.get(S.pages[i].id);
    const [, vy] = v.vp.convertToViewportPoint(typeof x === 'number' ? x : 0, y);
    $('viewer').scrollTop = v.div.offsetTop + Math.max(0, vy) - 8;
  }
}
function goBack() {
  if (!navHistory.length) return false;
  $('viewer').scrollTop = navHistory.pop();
  showBackChip();
  return true;
}
let backChipTimer;
function showBackChip() {
  const chip = $('backChip');
  chip.hidden = !navHistory.length;
  clearTimeout(backChipTimer);
  if (navHistory.length) backChipTimer = setTimeout(() => (chip.hidden = true), 8000);
}

async function buildContents() {
  const box = $('toc');
  box.textContent = '';
  navHistory.length = 0;
  showBackChip();
  const groups = [];
  for (let si = 0; si < S.sources.length; si++) {
    let outline = null;
    try { outline = await S.sources[si].doc.getOutline(); } catch { /* no outline */ }
    if (outline?.length) groups.push({ si, outline });
  }
  $('tabContents').classList.toggle('has-toc', groups.length > 0);
  contentsDetect = null;
  if (!groups.length) {
    const p = document.createElement('p');
    p.className = 'toc-empty';
    if (!S.sources.length) { p.textContent = 'Open a PDF to see its contents.'; box.append(p); return; }
    // no bookmarks: look for a contents page with links, or headings, the first time the tab is opened
    p.textContent = 'This PDF has no bookmarks. Looking for its contents…';
    box.append(p);
    const gen = ++contentsGen;
    contentsDetect = () => detectContents(gen);
    if (!$('tocPane').hidden) runContentsDetect();
    return;
  }
  renderOutline(box, groups);
}

let contentsGen = 0;
let contentsDetect = null;
function runContentsDetect() {
  const run = contentsDetect;
  contentsDetect = null;
  run?.();
}
function renderOutline(box, groups) {
  const build = (items, si, depth) => {
    const ul = document.createElement('ul');
    for (const it of items) {
      const li = document.createElement('li');
      const row = document.createElement('div');
      row.className = 'toc-row';
      const tog = document.createElement('button');
      tog.className = 'toc-toggle';
      const btn = document.createElement('button');
      btn.className = 'toc-item' + (it.level ? ' lvl' + it.level : '');
      btn.textContent = it.title || '(untitled)';
      if (it.bold) btn.style.fontWeight = '600';
      if (it.italic) btn.style.fontStyle = 'italic';
      btn.onclick = () => {
        if (it.dest) goToDest(si, it.dest);
        else if (it.url) window.open(it.url, '_blank', 'noopener');
        else return;
        if (matchMedia('(max-width: 700px)').matches) $('sidebar').classList.add('hidden');
      };
      row.append(tog, btn);
      li.append(row);
      if (it.items?.length) {
        const child = build(it.items, si, depth + 1);
        const open = depth === 0 && items.length < 8; // small outlines start expanded one level
        child.hidden = !open;
        tog.textContent = open ? '▾' : '▸';
        tog.setAttribute('aria-label', 'Expand or collapse');
        tog.onclick = () => { child.hidden = !child.hidden; tog.textContent = child.hidden ? '▸' : '▾'; };
        li.append(child);
      } else tog.disabled = true;
      ul.append(li);
    }
    return ul;
  };
  for (const g of groups) {
    if (groups.length > 1) {
      const h = document.createElement('div');
      h.className = 'toc-file';
      h.textContent = S.sources[g.si].name;
      box.append(h);
    }
    box.append(build(g.outline, g.si, 0));
  }
}
// Contents for PDFs without bookmarks: 1) the links on a printed contents page, 2) headings found by text size.
async function detectContents(gen) {
  const box = $('toc');
  const stale = () => gen !== contentsGen;
  const groups = [];
  let how = '';
  for (let si = 0; si < S.sources.length; si++) {
    if (S.sources[si].name === 'blank') continue;
    let items = await contentsFromLinks(si, stale);
    if (stale()) return;
    if (items.length >= 3) how ||= 'links';
    else {
      items = await contentsFromHeadings(si, stale);
      if (stale()) return;
      if (items.length >= 2) how = 'headings';
    }
    if (items.length >= 2) groups.push({ si, outline: items });
  }
  box.textContent = '';
  const note = document.createElement('p');
  note.className = 'toc-note';
  if (!groups.length) {
    note.textContent = 'This PDF has no table of contents: no bookmarks, no contents page with links, and no headings that stand out.';
    box.append(note);
    return;
  }
  note.textContent = how === 'headings'
    ? 'Detected from the headings (this PDF has no bookmarks), so it may be incomplete.'
    : 'Taken from the contents page (this PDF has no bookmarks).';
  box.append(note);
  $('tabContents').classList.add('has-toc');
  renderOutline(box, groups);
}
// text of a page that lies inside a rectangle (PDF coordinates)
function textInRect(items, [x1, y1, x2, y2]) {
  const l = Math.min(x1, x2) - 2, r = Math.max(x1, x2) + 2, b = Math.min(y1, y2) - 3, t = Math.max(y1, y2) + 3;
  return items
    .filter((it) => it.str.trim() && it.transform[4] >= l && it.transform[4] <= r && it.transform[5] >= b && it.transform[5] <= t)
    .sort((p, q) => q.transform[5] - p.transform[5] || p.transform[4] - q.transform[4])
    .map((it) => it.str).join(' ').replace(/\s+/g, ' ');
}
const cleanLabel = (s) => s.replace(/\s+/g, ' ').replace(/[\s.·…_-]{3,}\s*[\dIVXLCivxlc]*\s*$/, '').replace(/\s+\d{1,4}\s*$/, '').trim();
async function contentsFromLinks(si, stale) {
  // a contents page is a page with several links to other pages; it may span pages, at the start or the end
  const src = S.sources[si];
  const n = src.pages.length;
  const toScan = [...new Set([...Array(Math.min(n, 40)).keys(), ...Array.from({ length: Math.min(n, 10) }, (_, k) => n - 1 - k)])].sort((p, q) => p - q);
  const perPage = new Map();
  for (const i of toScan) {
    if (stale()) return [];
    let annots;
    try { annots = await src.pages[i].getAnnotations({ intent: 'display' }); } catch { continue; }
    const links = annots.filter((a) => a.subtype === 'Link' && a.dest);
    if (links.length < 3) continue;
    const tc = await src.pages[i].getTextContent();
    const entries = [];
    for (const a of links) {
      const label = cleanLabel(textInRect(tc.items, a.rect));
      if (label.length < 2 || /^\d+$/.test(label)) continue;
      if (entries.length && entries[entries.length - 1].title === label) continue;
      entries.push({ title: label, dest: a.dest, items: [] });
    }
    if (entries.length >= 3) perPage.set(i, entries);
  }
  // the first run of consecutive pages that look like a contents page
  const pages = [...perPage.keys()];
  if (!pages.length) return [];
  const run = [pages[0]];
  for (const p of pages.slice(1)) { if (p === run[run.length - 1] + 1) run.push(p); else break; }
  return run.flatMap((p) => perPage.get(p));
}
async function contentsFromHeadings(si, stale) {
  const src = S.sources[si];
  const n = Math.min(src.pages.length, 400);
  const charsBySize = new Map();
  const lines = [];
  for (let i = 0; i < n; i++) {
    if (stale()) return [];
    if (i % 20 === 0) { const p = $('toc').querySelector('.toc-empty'); if (p) p.textContent = `Looking for headings… (page ${i + 1} of ${n})`; }
    const tc = await src.pages[i].getTextContent();
    const byLine = new Map();
    for (const it of tc.items) {
      const t = it.str;
      if (!t.trim()) continue;
      const size = Math.round(Math.hypot(it.transform[2], it.transform[3]) * 2) / 2;
      charsBySize.set(size, (charsBySize.get(size) || 0) + t.length);
      const key = Math.round(it.transform[5]);
      const line = byLine.get(key) || { page: i, y: it.transform[5], x: it.transform[4], size: 0, parts: [] };
      line.size = Math.max(line.size, size);
      line.x = Math.min(line.x, it.transform[4]);
      line.parts.push([it.transform[4], t, it.width || 0, size]);
      byLine.set(key, line);
    }
    for (const line of byLine.values()) {
      // some PDFs store words without space characters: add a space where there's a visible gap
      line.parts.sort((p, q) => p[0] - q[0]);
      line.text = line.parts.map((p, k) => {
        const prev = line.parts[k - 1];
        const gap = prev ? p[0] - (prev[0] + prev[2]) : 0;
        return (prev && gap > p[3] * 0.15 && !/\s$/.test(prev[1]) && !/^\s/.test(p[1]) ? ' ' : '') + p[1];
      }).join('').replace(/\s+/g, ' ').trim();
      lines.push(line);
    }
  }
  if (!charsBySize.size) return [];
  const body = [...charsBySize.entries()].sort((p, q) => q[1] - p[1])[0][0];
  let cands = lines.filter((l) => l.size >= body * 1.2 && l.text.length >= 2 && l.text.length <= 100 && !/^[\d\s.,:;–—-]+$/.test(l.text));
  // drop running headers/footers: the same text on many pages
  const count = new Map();
  for (const l of cands) count.set(l.text, (count.get(l.text) || 0) + 1);
  cands = cands.filter((l) => count.get(l.text) <= 2);
  // headings that wrap onto two lines: join consecutive lines of the same size
  const merged = [];
  for (const l of cands) {
    const prev = merged[merged.length - 1];
    if (prev && prev.page === l.page && prev.size === l.size && prev.y - l.y > 0 && prev.y - l.y < l.size * 1.6) { prev.text += ' ' + l.text; prev.y2 = l.y; continue; }
    merged.push({ ...l });
  }
  if (merged.length < 2 || merged.length > 600) return [];
  const sizes = [...new Set(merged.map((l) => l.size))].sort((p, q) => q - p).slice(0, 3);
  return merged
    .filter((l) => sizes.includes(l.size))
    .map((l) => ({ title: l.text, dest: [l.page, { name: 'XYZ' }, null, l.y + l.size], items: [], level: sizes.indexOf(l.size) + 1 }));
}

function showSidebarTab(name) {
  const pages = name === 'pages';
  $('tabPages').classList.toggle('active', pages);
  $('tabContents').classList.toggle('active', !pages);
  $('pagesPane').hidden = !pages;
  $('tocPane').hidden = pages;
  if (!pages) runContentsDetect();
}

function releasePage(id) {
  const v = views.get(id);
  if (!v || !v.key) return;
  v.task?.cancel();
  v.task = null;
  v.key = null;
  v.canvas.width = v.canvas.height = 0;
  v.textDiv.textContent = '';
  v.linkDiv.textContent = '';
}

// ---------- annotation overlay ----------
function el(tag, attrs, parent) {
  const e = document.createElementNS(SVGNS, tag);
  for (const k in attrs) e.setAttribute(k, attrs[k]);
  parent?.append(e);
  return e;
}
const toView = (vp, x, y) => vp.convertToViewportPoint(x, y);

function drawOverlay(p) {
  const v = views.get(p.id);
  if (!v) return;
  const { svg, vp } = v;
  svg.textContent = '';
  const rot = totalRot(p);
  for (const a of p.annots) {
    const g = el('g', { class: 'annot', 'data-aid': a.id }, svg);
    if (S.selected && S.selected.annotId === a.id) g.classList.add('selected');
    if (a.type === 'ink') {
      const d = a.points.map(([x, y], i) => { const [vx, vy] = toView(vp, x, y); return (i ? 'L' : 'M') + vx.toFixed(1) + ' ' + vy.toFixed(1); }).join('');
      el('path', { d, fill: 'none', stroke: 'transparent', 'stroke-width': Math.max(14, a.width * S.scale), 'stroke-linecap': 'round' }, g);
      el('path', { d, fill: 'none', stroke: a.color, 'stroke-width': a.width * S.scale, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, g);
    } else if (a.type === 'highlight' || a.type === 'whiteout') {
      const [x1, y1] = toView(vp, a.x1, a.y1), [x2, y2] = toView(vp, a.x2, a.y2);
      const r = { x: Math.min(x1, x2), y: Math.min(y1, y2), width: Math.abs(x2 - x1), height: Math.abs(y2 - y1) };
      if (a.type === 'highlight') el('rect', { ...r, fill: a.color, 'fill-opacity': 0.35, style: 'mix-blend-mode:multiply' }, g);
      else el('rect', { ...r, fill: '#fff' }, g);
      el('rect', { ...r, class: 'sel', fill: 'none' }, g);
    } else if (a.type === 'text' || a.type === 'image') {
      const [ax, ay] = toView(vp, a.x, a.y);
      const ang = (rot - a.rot + 360) % 360;
      const inner = el('g', { transform: `rotate(${ang} ${ax} ${ay})` }, g);
      if (a.type === 'text') {
        const fs = a.size * S.scale;
        const lines = a.text.split('\n');
        const t = el('text', { x: ax, y: ay, fill: a.color, 'font-size': fs, 'font-family': TEXT_FONT, style: 'white-space:pre' }, inner);
        lines.forEach((line, i) => {
          const ts = el('tspan', { x: ax, y: ay + i * fs * 1.2 }, t);
          ts.textContent = line || ' ';
        });
        // bounding box for hit-testing / selection outline
        const width = Math.max(...lines.map((l) => measureText(l, fs)), fs);
        el('rect', { x: ax - 2, y: ay - fs * 0.9, width: width + 4, height: fs * 1.2 * lines.length + 2, fill: 'transparent', class: 'sel' }, inner);
      } else {
        const w = a.w * S.scale, h = a.h * S.scale;
        el('image', { href: a.dataUrl, x: ax, y: ay - h, width: w, height: h, preserveAspectRatio: 'none' }, inner);
        el('rect', { x: ax, y: ay - h, width: w, height: h, fill: 'transparent', class: 'sel' }, inner);
      }
    }
  }
}

const measureCtx = document.createElement('canvas').getContext('2d');
function measureText(s, fs) {
  measureCtx.font = `${fs}px ${TEXT_FONT}`;
  return measureCtx.measureText(s).width;
}

function findAnnot(sel) {
  const p = sel && pageById(sel.pageId);
  return p ? [p, p.annots.find((a) => a.id === sel.annotId)] : [];
}
function select(pageId, annotId) {
  const prev = S.selected && pageById(S.selected.pageId);
  S.selected = annotId ? { pageId, annotId } : null;
  if (prev) drawOverlay(prev);
  const p = pageById(pageId);
  if (p && p !== prev) drawOverlay(p);
  updateButtons();
}
function deleteSelected() {
  const [p, a] = findAnnot(S.selected);
  if (!a) return;
  pushUndo();
  p.annots = p.annots.filter((x) => x !== a);
  S.selected = null;
  drawOverlay(p);
  refreshThumb(p);
  updateButtons();
}
function translateAnnot(a, dx, dy) {
  if (a.type === 'ink') a.points = a.points.map(([x, y]) => [x + dx, y + dy]);
  else if (a.x1 !== undefined) { a.x1 += dx; a.x2 += dx; a.y1 += dy; a.y2 += dy; }
  else { a.x += dx; a.y += dy; }
}

function localPoint(svg, e) {
  const r = svg.getBoundingClientRect();
  return [e.clientX - r.left, e.clientY - r.top];
}

function attachOverlayHandlers(pageId, svg) {
  let drag = null;

  svg.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const p = pageById(pageId);
    const v = views.get(pageId);
    if (!p || !v) return;
    const [vx, vy] = localPoint(svg, e);
    const [px, py] = v.vp.convertToPdfPoint(vx, vy);
    setCurrent(S.pages.indexOf(p));

    if (S.tool === 'select') {
      const g = e.target.closest('.annot');
      if (!g) { select(null, null); return; }
      const aid = +g.dataset.aid;
      select(pageId, aid);
      const a = p.annots.find((x) => x.id === aid);
      drag = { kind: 'move', a, last: [px, py], before: snapshot(), moved: false };
      svg.setPointerCapture(e.pointerId);
      e.preventDefault();
      return;
    }
    e.preventDefault();
    if (S.tool === 'text') { startTextEdit(p, vx, vy); return; }
    if (S.tool === 'sign') { placeSignature(p, vx, vy); return; }
    svg.setPointerCapture(e.pointerId);
    if (S.tool === 'ink') {
      const a = { id: uid(), type: 'ink', color: S.color, width: S.strokeWidth, points: [[px, py]] };
      drag = { kind: 'ink', a, before: snapshot() };
      p.annots.push(a);
    } else if (S.tool === 'highlight' || S.tool === 'whiteout') {
      const a = { id: uid(), type: S.tool, color: S.color, x1: px, y1: py, x2: px, y2: py };
      drag = { kind: 'rect', a, before: snapshot() };
      p.annots.push(a);
    }
    drawOverlay(p);
  });

  svg.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const p = pageById(pageId), v = views.get(pageId);
    const [vx, vy] = localPoint(svg, e);
    const [px, py] = v.vp.convertToPdfPoint(vx, vy);
    if (drag.kind === 'move') {
      translateAnnot(drag.a, px - drag.last[0], py - drag.last[1]);
      drag.last = [px, py];
      drag.moved = true;
    } else if (drag.kind === 'ink') {
      const pts = drag.a.points, last = pts[pts.length - 1];
      if (Math.hypot(px - last[0], py - last[1]) * S.scale < 1.5) return;
      pts.push([px, py]);
    } else {
      drag.a.x2 = px; drag.a.y2 = py;
    }
    drawOverlay(p);
  });

  const end = () => {
    if (!drag) return;
    const p = pageById(pageId);
    const d = drag;
    drag = null;
    if (d.kind === 'move' && !d.moved) return;
    if (d.kind === 'rect' && Math.abs(d.a.x2 - d.a.x1) * S.scale < 3 && Math.abs(d.a.y2 - d.a.y1) * S.scale < 3) {
      p.annots = p.annots.filter((x) => x !== d.a);
      drawOverlay(p);
      return;
    }
    if (d.kind === 'ink' && d.a.points.length === 1) d.a.points.push([d.a.points[0][0] + 0.1, d.a.points[0][1]]);
    S.undo.push(d.before); S.redo = []; setDirty(); updateButtons();
    drawOverlay(p);
    refreshThumb(p);
  };
  svg.addEventListener('pointerup', end);
  svg.addEventListener('pointercancel', end);

  svg.addEventListener('dblclick', (e) => {
    if (S.tool !== 'select') return;
    const g = e.target.closest('.annot');
    if (!g) return;
    const p = pageById(pageId);
    const a = p.annots.find((x) => x.id === +g.dataset.aid);
    if (a?.type !== 'text') return;
    const v = views.get(pageId);
    const [ax, ay] = toView(v.vp, a.x, a.y);
    startTextEdit(p, ax, ay - a.size * S.scale, a);
  });
}

// text editing via a floating textarea
let activeEditor = null;
function startTextEdit(p, vx, vy, existing = null) {
  finishTextEdit();
  const v = views.get(p.id);
  const size = existing ? existing.size : S.textSize;
  const fs = size * S.scale;
  const ta = document.createElement('textarea');
  ta.className = 'text-edit';
  ta.style.left = vx + 'px';
  ta.style.top = vy + 'px';
  ta.style.fontSize = fs + 'px';
  ta.style.color = existing ? existing.color : S.color;
  ta.value = existing ? existing.text : '';
  ta.rows = 1;
  const autosize = () => {
    ta.style.height = 'auto';
    ta.style.width = 'auto';
    ta.style.height = ta.scrollHeight + 'px';
    const lines = ta.value.split('\n');
    ta.style.width = Math.max(...lines.map((l) => measureText(l, fs)), fs * 2) + fs + 'px';
  };
  ta.addEventListener('input', autosize);
  ta.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); finishTextEdit(); }
    if (e.key === 'Escape') { ta.value = existing ? existing.text : ''; finishTextEdit(); }
    e.stopPropagation();
  });
  ta.addEventListener('blur', () => setTimeout(finishTextEdit, 0));
  v.div.append(ta);
  const before = snapshot();
  if (existing) { p.annots = p.annots.filter((x) => x !== existing); drawOverlay(p); }
  activeEditor = { ta, p, vx, vy, existing, size, before };
  autosize();
  ta.focus({ preventScroll: true });
  requestAnimationFrame(() => { if (activeEditor?.ta === ta) ta.focus({ preventScroll: true }); });
}
function finishTextEdit() {
  if (!activeEditor) return;
  const { ta, p, vx, vy, existing, size, before } = activeEditor;
  activeEditor = null;
  const text = ta.value.replace(/\s+$/, '');
  ta.remove();
  const v = views.get(p.id);
  if (!v || !pageById(p.id)) return;
  if (existing && existing.text === text) { p.annots.push(existing); drawOverlay(p); return; }
  if (text || existing) { S.undo.push(before); S.redo = []; setDirty(); }
  if (text) {
    const [x, y] = v.vp.convertToPdfPoint(vx, vy + size * S.scale * 0.9);
    p.annots.push(existing ? { ...existing, text } : { id: uid(), type: 'text', text, size, color: S.color, x, y, rot: totalRot(p) });
  }
  drawOverlay(p);
  refreshThumb(p);
  updateButtons();
}

// ---------- signature ----------
function setupSignaturePad() {
  const pad = $('sigPad');
  const ctx = pad.getContext('2d');
  let drawing = false, last = null, hasInk = false;
  const pos = (e) => { const r = pad.getBoundingClientRect(); return [(e.clientX - r.left) * pad.width / r.width, (e.clientY - r.top) * pad.height / r.height]; };
  pad.addEventListener('pointerdown', (e) => { drawing = true; last = pos(e); pad.setPointerCapture(e.pointerId); });
  pad.addEventListener('pointermove', (e) => {
    if (!drawing) return;
    const pt = pos(e);
    ctx.strokeStyle = '#0b2a8a'; ctx.lineWidth = 3; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.beginPath(); ctx.moveTo(...last); ctx.lineTo(...pt); ctx.stroke();
    last = pt; hasInk = true;
  });
  const stop = () => { drawing = false; };
  pad.addEventListener('pointerup', stop);
  pad.addEventListener('pointercancel', stop);
  $('sigClear').onclick = () => { ctx.clearRect(0, 0, pad.width, pad.height); hasInk = false; };
  $('sigDialog').addEventListener('close', () => { if (!S.signature) setTool('select'); });
  $('sigOk').addEventListener('click', () => {
    if (!hasInk) return;
    // crop to the drawn area
    const { data, width, height } = ctx.getImageData(0, 0, pad.width, pad.height);
    let x0 = width, y0 = height, x1 = 0, y1 = 0;
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      if (data[(y * width + x) * 4 + 3] > 0) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    }
    const pad8 = 6;
    x0 = Math.max(0, x0 - pad8); y0 = Math.max(0, y0 - pad8); x1 = Math.min(width - 1, x1 + pad8); y1 = Math.min(height - 1, y1 + pad8);
    const c = document.createElement('canvas');
    c.width = x1 - x0 + 1; c.height = y1 - y0 + 1;
    c.getContext('2d').drawImage(pad, x0, y0, c.width, c.height, 0, 0, c.width, c.height);
    S.signature = { dataUrl: c.toDataURL('image/png'), w: c.width, h: c.height };
    toast('Tap the page where the signature should go');
  });
}
function placeSignature(p, vx, vy) {
  if (!S.signature) { $('sigDialog').showModal(); return; }
  const v = views.get(p.id);
  const w = 160, h = w * S.signature.h / S.signature.w; // in PDF points
  const [x, y] = v.vp.convertToPdfPoint(vx - (w * S.scale) / 2, vy + (h * S.scale) / 2);
  pushUndo();
  const a = { id: uid(), type: 'image', dataUrl: S.signature.dataUrl, x, y, w, h, rot: totalRot(p) };
  p.annots.push(a);
  setTool('select');
  select(p.id, a.id);
  refreshThumb(p);
}

// ---------- thumbnails & page operations ----------
function buildThumbs() {
  const ol = $('thumbs');
  ol.textContent = '';
  S.pages.forEach((p, i) => {
    const li = document.createElement('li');
    li.dataset.id = p.id;
    li.draggable = true;
    li.innerHTML = `<div class="thumb"></div><div class="meta"><span>${i + 1}</span>
      <button data-act="up" title="Move up" aria-label="Move page up">▲</button>
      <button data-act="down" title="Move down" aria-label="Move page down">▼</button>
      <button data-act="rot" title="Rotate 90°" aria-label="Rotate page">⟳</button>
      <button data-act="del" title="Delete page" aria-label="Delete page">✕</button></div>`;
    if (i === S.current) li.classList.add('current');
    ol.append(li);
    thumbObserver.observe(li);
  });
}
const thumbObserver = new IntersectionObserver((entries) => {
  for (const en of entries) {
    if (!en.isIntersecting || en.target.dataset.done) continue;
    en.target.dataset.done = '1';
    const p = pageById(+en.target.dataset.id);
    if (p) drawThumb(p, en.target.querySelector('.thumb'));
  }
}, { root: $('thumbs'), rootMargin: '300px 0px' });

async function drawThumb(p, holder) {
  const base = viewportFor(p, 1);
  const scale = 150 / Math.max(base.width, base.height);
  const vp = viewportFor(p, scale);
  const c = document.createElement('canvas');
  const r = 2;
  c.width = vp.width * r; c.height = vp.height * r;
  c.style.width = vp.width + 'px'; c.style.height = vp.height + 'px';
  const ctx = c.getContext('2d');
  try {
    await srcPage(p).render({ canvasContext: ctx, viewport: vp, transform: [r, 0, 0, r, 0, 0] }).promise;
  } catch { return; }
  // paint annotations roughly on top
  ctx.setTransform(r, 0, 0, r, 0, 0);
  for (const a of p.annots) {
    ctx.fillStyle = ctx.strokeStyle = a.type === 'whiteout' ? '#fff' : a.color || '#000';
    if (a.type === 'ink') {
      ctx.lineWidth = Math.max(0.5, a.width * scale); ctx.beginPath();
      a.points.forEach(([x, y], i) => { const [vx, vy] = vp.convertToViewportPoint(x, y); i ? ctx.lineTo(vx, vy) : ctx.moveTo(vx, vy); });
      ctx.stroke();
    } else if (a.x1 !== undefined) {
      const [x1, y1] = vp.convertToViewportPoint(a.x1, a.y1), [x2, y2] = vp.convertToViewportPoint(a.x2, a.y2);
      ctx.globalAlpha = a.type === 'highlight' ? 0.35 : 1;
      ctx.fillRect(Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1));
      ctx.globalAlpha = 1;
    } else if (a.type === 'text') {
      const [x, y] = vp.convertToViewportPoint(a.x, a.y);
      ctx.font = `${a.size * scale}px ${TEXT_FONT}`;
      ctx.fillText(a.text.split('\n')[0], x, y);
    } else if (a.type === 'image') {
      const [x, y] = vp.convertToViewportPoint(a.x, a.y);
      ctx.fillStyle = '#0b2a8a55';
      ctx.fillRect(x, y - a.h * scale, a.w * scale, a.h * scale);
    }
  }
  holder.textContent = '';
  holder.append(c);
}
function refreshThumb(p) {
  const li = $('thumbs').querySelector(`li[data-id="${p.id}"]`);
  if (li) drawThumb(p, li.querySelector('.thumb'));
}

function pageAction(act, i) {
  const p = S.pages[i];
  if (!p) return;
  if (act === 'del') {
    if (S.pages.length === 1) { toast("Can't delete the only page"); return; }
    pushUndo(); S.pages.splice(i, 1);
  } else if (act === 'rot') {
    pushUndo(); p.rot = (p.rot + 90) % 360;
  } else if (act === 'up' && i > 0) {
    pushUndo(); S.pages.splice(i - 1, 0, S.pages.splice(i, 1)[0]); S.current = i - 1;
  } else if (act === 'down' && i < S.pages.length - 1) {
    pushUndo(); S.pages.splice(i + 1, 0, S.pages.splice(i, 1)[0]); S.current = i + 1;
  } else return;
  S.selected = null;
  const keep = S.current;
  rebuild();
  goToPage(keep, false);
}

function setupThumbEvents() {
  const ol = $('thumbs');
  ol.addEventListener('click', (e) => {
    const li = e.target.closest('li');
    if (!li) return;
    const i = S.pages.findIndex((p) => p.id === +li.dataset.id);
    const btn = e.target.closest('button');
    if (btn) pageAction(btn.dataset.act, i);
    else {
      goToPage(i);
      if (matchMedia('(max-width: 700px)').matches) $('sidebar').classList.add('hidden');
    }
  });
  let dragId = null;
  ol.addEventListener('dragstart', (e) => { dragId = +e.target.closest('li')?.dataset.id; e.dataTransfer.effectAllowed = 'move'; });
  ol.addEventListener('dragover', (e) => {
    if (dragId == null) return;
    e.preventDefault();
    ol.querySelectorAll('.drag-over').forEach((x) => x.classList.remove('drag-over'));
    e.target.closest('li')?.classList.add('drag-over');
  });
  ol.addEventListener('drop', (e) => {
    e.preventDefault();
    const li = e.target.closest('li');
    if (dragId == null || !li) return;
    const from = S.pages.findIndex((p) => p.id === dragId);
    const to = S.pages.findIndex((p) => p.id === +li.dataset.id);
    dragId = null;
    if (from === to || from < 0) { buildThumbs(); return; }
    pushUndo();
    S.pages.splice(to, 0, S.pages.splice(from, 1)[0]);
    rebuild();
    goToPage(to, false);
  });
  ol.addEventListener('dragend', () => { dragId = null; ol.querySelectorAll('.drag-over').forEach((x) => x.classList.remove('drag-over')); });
}

// ---------- navigation & zoom ----------
function setCurrent(i) {
  if (i === S.current || i < 0) return;
  S.current = i;
  $('pageNum').value = i + 1;
  const ol = $('thumbs');
  ol.querySelector('.current')?.classList.remove('current');
  const li = ol.children[i];
  if (li) {
    li.classList.add('current');
    const r = li.getBoundingClientRect(), pr = ol.getBoundingClientRect();
    if (r.top < pr.top || r.bottom > pr.bottom) li.scrollIntoView({ block: 'nearest' });
  }
}
function goToPage(i, flash = true) {
  i = Math.max(0, Math.min(S.pages.length - 1, i));
  const v = views.get(S.pages[i]?.id);
  if (!v) return;
  $('viewer').scrollTop = v.div.offsetTop - 8;
  S.current = -1;
  setCurrent(i);
  if (flash) { v.div.classList.remove('pageflash'); void v.div.offsetWidth; v.div.classList.add('pageflash'); }
}
function trackCurrentPage() {
  const viewer = $('viewer');
  const mid = viewer.scrollTop + viewer.clientHeight / 3;
  let best = 0;
  S.pages.forEach((p, i) => { const v = views.get(p.id); if (v && v.div.offsetTop <= mid) best = i; });
  setCurrent(best);
}
function setScale(s, anchor) {
  s = Math.max(0.1, Math.min(6, s));
  if (Math.abs(s - S.scale) < 1e-3 || !S.pages.length) return;
  finishTextEdit();
  const viewer = $('viewer');
  const ax = anchor ? anchor[0] : viewer.clientWidth / 2, ay = anchor ? anchor[1] : viewer.clientHeight / 2;
  const fx = (viewer.scrollLeft + ax) / viewer.scrollWidth, fy = (viewer.scrollTop + ay) / viewer.scrollHeight;
  S.scale = s;
  rebuild();
  viewer.scrollLeft = fx * viewer.scrollWidth - ax;
  viewer.scrollTop = fy * viewer.scrollHeight - ay;
}
function zoomStep(dir) {
  if (mode === 'doc') { docs.zoom(dir); updateZoomLabel(); return; }
  const i = ZOOMS.findIndex((z) => z > S.scale + 1e-3);
  if (dir > 0) setScale(i === -1 ? ZOOMS[ZOOMS.length - 1] : ZOOMS[i]);
  else { const lower = ZOOMS.filter((z) => z < S.scale - 1e-3); setScale(lower.length ? lower[lower.length - 1] : ZOOMS[0]); }
}
function fitWidth(apply = true) {
  if (mode === 'doc') { if (apply) { docs.zoom(0); updateZoomLabel(); } return; }
  if (!S.pages.length) return;
  const w = Math.max(...S.pages.map((p) => viewportFor(p, 1).width));
  const avail = $('viewer').clientWidth - (matchMedia('(max-width: 700px)').matches ? 8 : 40);
  const s = Math.min(3, avail / w);
  if (apply) setScale(s); else S.scale = s;
}
function updateZoomLabel() { $('btnZoomLabel').textContent = Math.round((mode === 'doc' ? docs.zoomLevel : S.scale) * 100) + '%'; }

// pinch-to-zoom on touch screens
function setupPinch() {
  const viewer = $('viewer');
  const pts = new Map();
  let start = null;
  viewer.addEventListener('touchstart', (e) => {
    if (e.touches.length === 2) {
      const [a, b] = e.touches;
      const r = viewer.getBoundingClientRect();
      start = { d: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY), scale: S.scale, cx: (a.clientX + b.clientX) / 2 - r.left, cy: (a.clientY + b.clientY) / 2 - r.top };
    }
  }, { passive: true });
  viewer.addEventListener('touchmove', (e) => {
    if (!start || e.touches.length !== 2) return;
    e.preventDefault();
    const [a, b] = e.touches;
    const ratio = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) / start.d;
    $('pages').style.transformOrigin = `${viewer.scrollLeft + start.cx}px ${viewer.scrollTop + start.cy}px`;
    $('pages').style.transform = `scale(${ratio})`;
    start.ratio = ratio;
  }, { passive: false });
  viewer.addEventListener('touchend', (e) => {
    if (!start || e.touches.length) return;
    $('pages').style.transform = '';
    if (start.ratio) setScale(start.scale * start.ratio, [start.cx, start.cy]);
    start = null;
  });
  void pts;
}

// ---------- search ----------
function markSearchHits(textDiv) {
  const q = S.search.q;
  for (const span of textDiv.querySelectorAll('span.hit')) span.classList.remove('hit');
  if (!q) return;
  for (const span of textDiv.querySelectorAll('span')) {
    if (span.textContent.toLowerCase().includes(q)) span.classList.add('hit');
  }
}
async function searchNext() {
  const q = $('search').value.trim().toLowerCase();
  if (!q || !S.pages.length) { S.search.q = ''; views.forEach((v) => markSearchHits(v.textDiv)); return; }
  const restart = q !== S.search.q;
  S.search.q = q;
  views.forEach((v) => markSearchHits(v.textDiv));
  const n = S.pages.length;
  const startAt = restart ? S.current : S.search.lastPage + 1;
  for (let k = 0; k < n; k++) {
    const i = (startAt + k) % n;
    const tc = await srcPage(S.pages[i]).getTextContent();
    const text = tc.items.map((it) => it.str + (it.hasEOL ? '\n' : '')).join('').toLowerCase();
    if (text.includes(q)) {
      S.search.lastPage = i;
      goToPage(i);
      toast(`Found on page ${i + 1} — press Enter for next`);
      return;
    }
  }
  toast(`"${q}" not found`);
}

// ---------- saving ----------
function sanitizeFor(font, text) {
  const set = new Set(font.getCharacterSet());
  let replaced = false;
  const out = [...text].map((ch) => {
    if (ch === '\n' || set.has(ch.codePointAt(0))) return ch;
    replaced = true;
    return '?';
  }).join('');
  return [out, replaced];
}

function stripInternalLinks(page, PDFName, PDFArray, PDFDict) {
  const annots = page.node.lookupMaybe(PDFName.of('Annots'), PDFArray);
  if (!annots) return;
  for (let i = annots.size() - 1; i >= 0; i--) {
    const a = annots.lookupMaybe(i, PDFDict);
    if (!a || a.get(PDFName.of('Subtype')) !== PDFName.of('Link')) continue;
    const action = a.lookupMaybe(PDFName.of('A'), PDFDict);
    const isGoTo = action && action.get(PDFName.of('S')) === PDFName.of('GoTo');
    if (a.has(PDFName.of('Dest')) || isGoTo) annots.remove(i);
  }
}

// Re-creates internal links and the table of contents, pointing at the pages of the new file.
async function writeLinksAndOutline(out) {
  const { PDFName, PDFHexString, PDFArray } = PDFLib;
  const ctx = out.context;
  const outPages = out.getPages();
  const target = new Map(); // "src:idx" -> first output page
  S.pages.forEach((p, i) => { const k = p.src + ':' + p.idx; if (!target.has(k)) target.set(k, outPages[i]); });
  const destArray = async (si, dest) => {
    const r = await resolveDest(si, dest);
    const page = r && target.get(si + ':' + r.pageIndex);
    if (!page) return null;
    const args = r.args.map((v) => (typeof v === 'number' && isFinite(v) ? v : null));
    return ctx.obj([page.ref, PDFName.of(r.kind), ...args]);
  };
  // links
  for (let i = 0; i < S.pages.length; i++) {
    const p = S.pages[i];
    let annots;
    try { annots = await srcPage(p).getAnnotations({ intent: 'display' }); } catch { continue; }
    for (const a of annots) {
      if (a.subtype !== 'Link' || !a.dest) continue;
      const dest = await destArray(p.src, a.dest);
      if (!dest) continue;
      const ref = ctx.register(ctx.obj({ Type: 'Annot', Subtype: 'Link', Rect: a.rect, Border: [0, 0, 0], Dest: dest }));
      outPages[i].node.addAnnot(ref);
    }
  }
  // outline
  const roots = [];
  const convert = async (items, si) => {
    const res = [];
    for (const it of items || []) {
      const kids = await convert(it.items, si);
      const dest = it.dest ? await destArray(si, it.dest) : null;
      if (!dest && !it.url && !kids.length) continue;
      res.push({ title: it.title || '', dest, url: it.url, kids });
    }
    return res;
  };
  for (let si = 0; si < S.sources.length; si++) {
    let outline = null;
    try { outline = await S.sources[si].doc.getOutline(); } catch { /* none */ }
    if (outline?.length) roots.push(...(await convert(outline, si)));
  }
  if (!roots.length) return;
  const write = (nodes, parentRef) => {
    const refs = nodes.map(() => ctx.nextRef());
    let count = 0;
    nodes.forEach((n, i) => {
      const d = ctx.obj({ Title: PDFHexString.fromText(n.title), Parent: parentRef });
      if (i > 0) d.set(PDFName.of('Prev'), refs[i - 1]);
      if (i < nodes.length - 1) d.set(PDFName.of('Next'), refs[i + 1]);
      if (n.dest) d.set(PDFName.of('Dest'), n.dest);
      else if (n.url) d.set(PDFName.of('A'), ctx.obj({ S: 'URI', URI: PDFLib.PDFString.of(n.url) }));
      if (n.kids.length) {
        const sub = write(n.kids, refs[i]);
        d.set(PDFName.of('First'), sub.first);
        d.set(PDFName.of('Last'), sub.last);
        d.set(PDFName.of('Count'), ctx.obj(-sub.count)); // collapsed
      }
      ctx.assign(refs[i], d);
      count++;
    });
    return { first: refs[0], last: refs[refs.length - 1], count };
  };
  const rootRef = ctx.nextRef();
  const top = write(roots, rootRef);
  ctx.assign(rootRef, ctx.obj({ Type: 'Outlines', First: top.first, Last: top.last, Count: top.count }));
  out.catalog.set(PDFName.of('Outlines'), rootRef);
  void PDFArray;
}

async function buildPdf() {
  const { PDFDocument, StandardFonts, degrees, LineCapStyle, BlendMode, PDFName, PDFArray, PDFDict } = PDFLib;
  const out = await PDFDocument.create();
  // Text you add is written with an embedded Unicode font (Latin, Cyrillic, Armenian); only the letters used are stored.
  let font = null;
  if (S.pages.some((p) => p.annots.some((a) => a.type === 'text'))) {
    try {
      await loadScript('vendor/fontkit.umd.min.js');
      out.registerFontkit(window.fontkit);
      const fontBytes = new Uint8Array(await (await fetch('vendor/text-font.ttf')).arrayBuffer());
      font = await out.embedFont(fontBytes, { subset: true });
    } catch (e) { console.warn('Unicode font unavailable, falling back to Helvetica', e); }
  }
  if (!font) font = await out.embedFont(StandardFonts.Helvetica);
  // copy pages per source in one go so shared resources are only copied once
  const bySrc = new Map();
  S.pages.forEach((p) => { if (!bySrc.has(p.src)) bySrc.set(p.src, []); bySrc.get(p.src).push(p.idx); });
  const copied = new Map();
  for (const [si, idxs] of bySrc) {
    const lib = await PDFDocument.load(S.sources[si].bytes, { ignoreEncryption: true });
    const uniq = [...new Set(idxs)];
    // internal links point at page objects of the old file; drop them here and re-create them below
    for (const idx of uniq) stripInternalLinks(lib.getPage(idx), PDFName, PDFArray, PDFDict);
    const pages = await out.copyPages(lib, uniq);
    uniq.forEach((idx, k) => copied.set(si + ':' + idx, pages[k]));
  }
  const images = new Map();
  let replacedChars = false;
  const used = new Set();
  for (const p of S.pages) {
    let page = copied.get(p.src + ':' + p.idx);
    if (used.has(page)) {
      // same source page used twice: copy again
      const lib = await PDFDocument.load(S.sources[p.src].bytes, { ignoreEncryption: true });
      stripInternalLinks(lib.getPage(p.idx), PDFName, PDFArray, PDFDict);
      [page] = await out.copyPages(lib, [p.idx]);
    }
    used.add(page);
    out.addPage(page);
    page.setRotation(degrees(totalRot(p)));
    for (const a of p.annots) {
      if (a.type === 'ink') {
        const color = hexToRgb(a.color);
        for (let i = 1; i < a.points.length; i++) {
          const [x1, y1] = a.points[i - 1], [x2, y2] = a.points[i];
          page.drawLine({ start: { x: x1, y: y1 }, end: { x: x2, y: y2 }, thickness: a.width, color, lineCap: LineCapStyle.Round });
        }
      } else if (a.type === 'highlight' || a.type === 'whiteout') {
        const x = Math.min(a.x1, a.x2), y = Math.min(a.y1, a.y2);
        const width = Math.abs(a.x2 - a.x1), height = Math.abs(a.y2 - a.y1);
        if (a.type === 'highlight') page.drawRectangle({ x, y, width, height, color: hexToRgb(a.color), opacity: 0.35, blendMode: BlendMode.Multiply });
        else page.drawRectangle({ x, y, width, height, color: PDFLib.rgb(1, 1, 1) });
      } else if (a.type === 'text') {
        const [text, rep] = sanitizeFor(font, a.text);
        replacedChars ||= rep;
        page.drawText(text, { x: a.x, y: a.y, size: a.size, font, color: hexToRgb(a.color), lineHeight: a.size * 1.2, rotate: degrees(a.rot) });
      } else if (a.type === 'image') {
        if (!images.has(a.dataUrl)) images.set(a.dataUrl, await out.embedPng(a.dataUrl));
        page.drawImage(images.get(a.dataUrl), { x: a.x, y: a.y, width: a.w, height: a.h, rotate: degrees(a.rot) });
      }
    }
  }
  await writeLinksAndOutline(out);
  out.setProducer('PDF Studio');
  out.setModificationDate(new Date());
  if (replacedChars) toast('Note: some characters are not supported by the built-in font and were replaced with "?"', 5000);
  return out.save();
}

// Writes bytes to the opened file (or a new one): native pickers on Android, File System Access on
// desktop browsers, otherwise a download. Returns { name, handle } or null if cancelled/failed.
async function writeOut(bytes, name, mime, asNew, handle) {
  if (Native) {
    sendToNative(bytes, name, mime);
    const res = await new Promise((resolve) => { nativeSaveResolve = resolve; Native.saveCommit(!!asNew); });
    if (!res.ok) { toast(res.msg === 'cancelled' ? 'Save cancelled' : 'Save failed: ' + res.msg, 5000); return null; }
    return { name: res.name || name, handle: null };
  }
  const ext = (/\.([^./\\]+)$/.exec(name) || [])[1] || 'txt';
  const blob = new Blob([bytes], { type: mime });
  if (asNew) handle = null;
  if (!handle && 'showSaveFilePicker' in window) {
    try {
      handle = await window.showSaveFilePicker({ suggestedName: name, types: [{ description: ext.toUpperCase() + ' file', accept: { [mime]: ['.' + ext] } }] });
    } catch (e) { if (e.name === 'AbortError') { toast('Save cancelled'); return null; } handle = null; }
  }
  if (handle) {
    if ((await handle.queryPermission?.({ mode: 'readwrite' })) !== 'granted') await handle.requestPermission?.({ mode: 'readwrite' });
    const w = await handle.createWritable();
    await w.write(blob);
    await w.close();
    return { name: handle.name, handle };
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = asNew ? name.replace(/(\.[^.]+)?$/, (m) => '-copy' + m) : name;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  return { name, handle: null };
}

async function save(asNew = false) {
  if (mode === 'doc') return saveDoc(asNew);
  if (!S.pages.length) return;
  finishTextEdit();
  try {
    toast('Saving…', 10000);
    const bytes = await buildPdf();
    const res = await writeOut(bytes, S.fileName, 'application/pdf', asNew, S.fileHandle);
    if (!res) return;
    S.fileName = res.name;
    if (res.handle) S.fileHandle = res.handle;
    setDirty(false);
    toast('Saved ' + S.fileName);
  } catch (e) {
    console.error(e);
    toast('Save failed: ' + e.message, 6000);
  }
}
async function saveDoc(asNew) {
  if (!docs.isOpen || !docs.editable) return;
  try {
    const d = docs.getSaveData();
    const res = await writeOut(d.bytes, d.name, d.mime, asNew, docHandle);
    if (!res) return;
    if (res.handle) docHandle = res.handle;
    docs.markSaved(res.name);
    document.title = docs.name + ' – PDF Studio';
    toast('Saved ' + docs.name + (d.converted ? ' (as UTF-8)' : ''));
  } catch (e) {
    console.error(e);
    toast('Save failed: ' + e.message, 6000);
  }
}
// Hands the PDF bytes to the Android side in base64 chunks (the JS bridge only carries strings).
let nativeSaveResolve = null;
window.__nativeSaveResult = (ok, name, msg) => { const r = nativeSaveResolve; nativeSaveResolve = null; r?.({ ok, name, msg }); };
function sendToNative(bytes, name = S.fileName, mime = 'application/pdf') {
  const CHUNK = 3 * 256 * 1024; // multiple of 3 so each chunk is independent base64
  Native.saveBegin(name, mime);
  for (let i = 0; i < bytes.length; i += CHUNK) {
    const part = bytes.subarray(i, i + CHUNK);
    let bin = '';
    for (let j = 0; j < part.length; j += 0x8000) bin += String.fromCharCode.apply(null, part.subarray(j, j + 0x8000));
    Native.saveChunk(btoa(bin));
  }
}
const SHARE_BLOCKED = "Your browser doesn't allow sharing this file type (it only shares PDFs, pictures and text). Tap Convert to PDF and share the PDF, or use Save as and send the file yourself.";
async function share() {
  if (mode === 'doc') {
    try {
      const d = docs.getSaveData();
      if (Native) { sendToNative(d.bytes, d.name, d.mime); Native.shareCommit(); return; }
      const file = new File([d.bytes], d.name, { type: d.mime });
      // browsers only share some file types (PDF, pictures, text, CSV…), not Office files or e-books
      if (!navigator.canShare?.({ files: [file] })) { toast(SHARE_BLOCKED, 8000); return; }
      await navigator.share({ files: [file], title: d.name });
    } catch (e) {
      if (e.name === 'NotAllowedError') toast(SHARE_BLOCKED, 8000);
      else if (e.name !== 'AbortError') toast('Share failed: ' + e.message, 5000);
    }
    return;
  }
  try {
    finishTextEdit();
    const bytes = await buildPdf();
    if (Native) { sendToNative(bytes); Native.shareCommit(); return; }
    const file = new File([bytes], S.fileName, { type: 'application/pdf' });
    await navigator.share({ files: [file], title: S.fileName });
  } catch (e) { if (e.name !== 'AbortError') toast('Share failed: ' + e.message, 5000); }
}

// ---------- UI wiring ----------
function setTool(t) {
  finishTextEdit();
  S.tool = t;
  document.body.dataset.tool = t;
  document.querySelectorAll('#toolbar [data-tool]').forEach((b) => b.classList.toggle('active', b.dataset.tool === t));
  if (t !== 'select') select(null, null);
  fillSizeSelect();
  if (t === 'sign') {
    if (!S.pages.length) { setTool('select'); return; }
    S.signature = null;
    $('sigClear').click();
    $('sigDialog').showModal();
  }
}
function fillSizeSelect() {
  const sel = $('size');
  const isText = S.tool === 'text' || S.tool === 'select';
  const list = isText ? TEXT_SIZES : STROKE_SIZES;
  const cur = isText ? S.textSize : S.strokeWidth;
  sel.innerHTML = list.map((n) => `<option value="${n}" ${n === cur ? 'selected' : ''}>${n}${isText ? ' pt' : ' px'}</option>`).join('');
  sel.title = isText ? 'Text size' : 'Stroke width';
}
function updateButtons() {
  if (mode === 'doc') {
    $('btnSave').disabled = $('btnSaveAs').disabled = !docs.editable;
    $('btnShare').disabled = !docs.isOpen;
    $('btnUndo').disabled = $('btnRedo').disabled = !docs.hasEditor;
    return;
  }
  const has = S.pages.length > 0;
  $('btnSave').disabled = $('btnSaveAs').disabled = !has;
  $('btnShare').disabled = !has;
  $('btnMerge').disabled = $('btnBlank').disabled = !has;
  $('btnUndo').disabled = !S.undo.length;
  $('btnRedo').disabled = !S.redo.length;
  $('btnDelete').disabled = !S.selected;
}

// Reading on a touch screen: the toolbar slides away while you scroll down; tap the top edge to bring it back.
let chromeHidden = false;
let chromeQuietUntil = 0; // scroll jumps caused by hiding/showing the toolbar itself are ignored until then
const chromeHeight = () => $('toolbar').offsetHeight + (mode === 'doc' ? $('docBar').offsetHeight : 0);
function showChrome() {
  if (!chromeHidden) return false;
  chromeHidden = false;
  chromeQuietUntil = performance.now() + 250;
  document.body.classList.remove('chrome-hidden');
  return true;
}
function hideChrome(scroller) {
  if (chromeHidden) return;
  const mobileSidebar = matchMedia('(max-width: 700px)').matches && !$('sidebar').classList.contains('hidden');
  // not while editing: a tool is active, or the cursor is in a text field / the code editor / a table cell
  const typing = document.activeElement?.closest?.('input, textarea, select, [contenteditable], .cm-editor');
  if (S.tool !== 'select' || activeEditor || $('sigDialog').open || typing || mobileSidebar) return;
  // only worth it when there's plenty to scroll: hiding makes the view taller, and with a document that is
  // barely taller than the screen the browser would scroll it back up, toggling the toolbar again and again
  if (scroller && scroller.scrollHeight - scroller.clientHeight < chromeHeight() + 200) return;
  document.body.style.setProperty('--tb-h', $('toolbar').offsetHeight + 'px');
  chromeHidden = true;
  chromeQuietUntil = performance.now() + 250;
  document.body.classList.add('chrome-hidden');
}
function setupAutoHide() {
  if (!matchMedia('(pointer: coarse)').matches) return;
  const zone = document.createElement('div');
  zone.id = 'revealZone';
  zone.setAttribute('aria-label', 'Show toolbar');
  zone.addEventListener('click', showChrome);
  zone.addEventListener('touchstart', (e) => { e.preventDefault(); showChrome(); }, { passive: false });
  document.body.append(zone);
  const last = new WeakMap();
  let down = 0;
  document.addEventListener('scroll', (e) => {
    const el = e.target;
    if (!(el instanceof Element) || !el.matches('#viewer, #docBody, .cm-scroller')) return;
    const top = el.scrollTop, prev = last.has(el) ? last.get(el) : top;
    last.set(el, top);
    if (performance.now() < chromeQuietUntil) { down = 0; return; } // the layout just changed: not the user scrolling
    if (top < 8 && top < prev) { down = 0; showChrome(); return; } // scrolled back up to the very top
    down = top > prev ? down + (top - prev) : 0;
    if (down > 60) hideChrome(el);
  }, true);
  $('search').addEventListener('focus', showChrome);
}

// Pages panel on touch screens: swipe right (from the left part of the screen) to open it;
// tap outside it, swipe sideways outside it (either way), or swipe left on it to close it.
function setupDrawerGestures() {
  const sidebar = $('sidebar');
  const isOpen = () => !sidebar.classList.contains('hidden');
  // keep the dimmed backdrop in step with the panel, however it was opened or closed
  new MutationObserver(() => document.body.classList.toggle('sidebar-open', isOpen())).observe(sidebar, { attributes: true, attributeFilter: ['class'] });
  document.body.classList.toggle('sidebar-open', isOpen());
  $('sidebarBackdrop').addEventListener('click', () => sidebar.classList.add('hidden'));
  let start = null;
  const main = $('main');
  main.addEventListener('touchstart', (e) => {
    start = e.touches.length === 1
      ? { x: e.touches[0].clientX, y: e.touches[0].clientY, t: performance.now(), scrollLeft: $('viewer').scrollLeft, inPanel: sidebar.contains(e.target) }
      : null; // two fingers: pinch-zoom, not a swipe
  }, { passive: true });
  main.addEventListener('touchmove', (e) => { if (e.touches.length > 1) start = null; }, { passive: true });
  main.addEventListener('touchend', (e) => {
    const s = start;
    start = null;
    if (!s || mode !== 'pdf' || $('sigDialog').open || activeEditor) return;
    const t = e.changedTouches[0];
    const dx = t.clientX - s.x, dy = t.clientY - s.y;
    // a quick, mostly sideways swipe (slow drags select text instead)
    if (Math.abs(dx) < 70 || Math.abs(dy) > Math.abs(dx) * 0.5 || performance.now() - s.t > 700) return;
    if (dx > 0 && !isOpen()) {
      if (S.tool !== 'select') return; // drawing or writing on the page
      if (s.x > innerWidth * 0.4) return; // starts in the left part of the screen
      if (s.scrollLeft > 2 || $('viewer').scrollLeft > 2) return; // was panning a zoomed-in page sideways
      sidebar.classList.remove('hidden');
    } else if (isOpen() && matchMedia('(max-width: 700px)').matches && (dx < 0 || !s.inPanel)) {
      sidebar.classList.add('hidden'); // a swipe outside the panel (either way), or a left swipe on it
    }
  }, { passive: true });
}

function setup() {
  document.body.dataset.tool = 'select';
  document.body.dataset.mode = 'pdf';
  // once the text font is ready, redraw added text so sizes are measured with it
  document.fonts?.load(`16px ${TEXT_FONT}`).then(() => S.pages.forEach((p) => drawOverlay(p))).catch(() => {});
  fillSizeSelect();
  setupSignaturePad();
  setupThumbEvents();
  setupPinch();
  setupAutoHide();
  setupDrawerGestures();
  if (Native || navigator.canShare?.({ files: [new File([''], 'x.pdf', { type: 'application/pdf' })] })) $('btnShare').hidden = false;
  if (matchMedia('(max-width: 700px)').matches) $('sidebar').classList.add('hidden');

  const open = () => (Native ? Native.openDocument() : $('fileInput').click());
  $('btnOpen').onclick = open;
  $('btnOpen2').onclick = open;
  $('fileInput').onchange = (e) => { const f = e.target.files[0]; if (f) openAny(f); e.target.value = ''; };
  $('btnMerge').onclick = () => $('mergeInput').click();
  $('mergeInput').onchange = (e) => { const fs = [...e.target.files]; if (fs.length) appendFiles(fs); e.target.value = ''; };
  $('btnBlank').onclick = insertBlank;
  $('btnSave').onclick = () => save(false);
  $('btnSaveAs').onclick = () => save(true);
  $('btnShare').onclick = share;
  $('btnUndo').onclick = () => (mode === 'doc' ? docs.undo() : undo());
  $('btnRedo').onclick = () => (mode === 'doc' ? docs.redo() : redo());
  const docView = $('docView');
  docView.addEventListener('wheel', (e) => { if (e.ctrlKey) { e.preventDefault(); zoomStep(e.deltaY < 0 ? 1 : -1); } }, { passive: false });
  docView.addEventListener('dragover', (e) => { if (e.dataTransfer.types.includes('Files')) e.preventDefault(); });
  docView.addEventListener('drop', (e) => { const f = e.dataTransfer.files[0]; if (f) { e.preventDefault(); openAny(f); } });
  $('btnDelete').onclick = deleteSelected;
  $('btnSidebar').onclick = () => $('sidebar').classList.toggle('hidden');
  $('tabPages').onclick = () => showSidebarTab('pages');
  $('tabContents').onclick = () => showSidebarTab('contents');
  $('backChip').onclick = goBack;
  buildContents();
  $('btnZoomIn').onclick = () => zoomStep(1);
  $('btnZoomOut').onclick = () => zoomStep(-1);
  $('btnZoomLabel').onclick = () => fitWidth(true);
  document.querySelectorAll('#toolbar [data-tool]').forEach((b) => (b.onclick = () => setTool(b.dataset.tool)));
  $('color').oninput = (e) => {
    S.color = e.target.value;
    const [p, a] = findAnnot(S.selected);
    if (a && a.color !== undefined && a.type !== 'whiteout') { pushUndo(); a.color = S.color; drawOverlay(p); refreshThumb(p); }
  };
  $('size').onchange = (e) => {
    const n = +e.target.value;
    if (S.tool === 'text' || S.tool === 'select') S.textSize = n; else S.strokeWidth = n;
    const [p, a] = findAnnot(S.selected);
    if (a?.type === 'text') { pushUndo(); a.size = n; drawOverlay(p); refreshThumb(p); }
  };
  $('pageNum').onchange = (e) => goToPage(+e.target.value - 1);
  $('search').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); if (mode === 'doc') docs.find($('search').value); else searchNext(); } });
  $('search').addEventListener('search', () => { if (!$('search').value) { if (mode === 'doc') docs.find(''); else searchNext(); } });

  const viewer = $('viewer');
  let scrollRaf;
  viewer.addEventListener('scroll', () => { cancelAnimationFrame(scrollRaf); scrollRaf = requestAnimationFrame(trackCurrentPage); });
  viewer.addEventListener('wheel', (e) => {
    if (!e.ctrlKey) return;
    e.preventDefault();
    const r = viewer.getBoundingClientRect();
    setScale(S.scale * (e.deltaY < 0 ? 1.1 : 1 / 1.1), [e.clientX - r.left, e.clientY - r.top]);
  }, { passive: false });

  // drag & drop files
  viewer.addEventListener('dragover', (e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); viewer.classList.add('dragging'); } });
  viewer.addEventListener('dragleave', () => viewer.classList.remove('dragging'));
  viewer.addEventListener('drop', (e) => {
    viewer.classList.remove('dragging');
    const all = [...e.dataTransfer.files];
    if (!all.length) return;
    e.preventDefault();
    const files = all.filter((f) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name));
    if (files.length < all.length) { openAny(all.find((f) => !files.includes(f))); return; }
    if (S.pages.length && confirm('Add these pages to the current document?\n(Cancel opens the file instead.)')) appendFiles(files);
    else openFile(files[0]);
  });

  document.addEventListener('keydown', (e) => {
    const mod = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();
    const inEditor = e.target.closest?.('[contenteditable], .cm-editor');
    if (e.target.matches('input, textarea, select') || inEditor || mode === 'doc') {
      // only global shortcuts here; editors keep their own keys (undo, search, …)
      if (mod && k === 'o') { e.preventDefault(); open(); }
      else if (mod && k === 's') { e.preventDefault(); save(e.shiftKey); }
      else if (mode === 'doc' && !inEditor && !e.target.matches('input, textarea, select')) {
        if (mod && (k === '=' || k === '+')) { e.preventDefault(); zoomStep(1); }
        else if (mod && k === '-') { e.preventDefault(); zoomStep(-1); }
        else if (mod && k === 'f') { e.preventDefault(); $('search').focus(); }
      }
      return;
    }
    if (mod && k === 'o') { e.preventDefault(); open(); }
    else if (mod && k === 's') { e.preventDefault(); save(e.shiftKey); }
    else if (mod && k === 'z' && !e.shiftKey) { e.preventDefault(); undo(); }
    else if (mod && (k === 'y' || (k === 'z' && e.shiftKey))) { e.preventDefault(); redo(); }
    else if (mod && (k === '=' || k === '+')) { e.preventDefault(); zoomStep(1); }
    else if (mod && k === '-') { e.preventDefault(); zoomStep(-1); }
    else if (mod && k === 'f') { e.preventDefault(); $('search').focus(); }
    else if ((k === 'delete' || k === 'backspace') && S.selected) { e.preventDefault(); deleteSelected(); }
    else if (e.altKey && k === 'arrowleft') { e.preventDefault(); goBack(); }
    else if (k === 'escape') { select(null, null); setTool('select'); }
    else if (!mod && { v: 1, t: 1, d: 1, h: 1, w: 1, s: 1 }[k] && S.pages.length) {
      setTool({ v: 'select', t: 'text', d: 'ink', h: 'highlight', w: 'whiteout', s: 'sign' }[k]);
    }
    else if (k === 'pagedown' || (k === 'arrowright' && !S.selected)) { goToPage(S.current + 1, false); e.preventDefault(); }
    else if (k === 'pageup' || (k === 'arrowleft' && !S.selected)) { goToPage(S.current - 1, false); e.preventDefault(); }
  });
  window.addEventListener('beforeunload', (e) => { if (anyDirty()) { e.preventDefault(); e.returnValue = ''; } });
  let resizeT;
  window.addEventListener('resize', () => { clearTimeout(resizeT); resizeT = setTimeout(() => { if (S.pages.length && matchMedia('(max-width: 700px)').matches) fitWidth(true); }, 250); });

  // Windows: "Open with" from Explorer when installed (file_handlers)
  if ('launchQueue' in window) {
    window.launchQueue.setConsumer(async (params) => {
      const h = params.files?.[0];
      if (h) openAny(await h.getFile(), h);
    });
  }
  // Android: shared into the app (share_target) → service worker stashes the file
  if (new URLSearchParams(location.search).has('shared')) {
    history.replaceState(null, '', location.pathname);
    caches.open('shared-files').then(async (c) => {
      const r = await c.match('shared-file');
      if (!r) return;
      const name = decodeURIComponent(r.headers.get('x-file-name') || 'shared.pdf');
      await c.delete('shared-file');
      const blob = await r.blob();
      openAny(new File([blob], name, { type: blob.type }));
    });
  }
  if (Native) {
    // A PDF chosen in the native picker, or opened/shared from another app
    window.__nativeOpen = async (url, name, token) => {
      try {
        const blob = await (await fetch(url)).blob();
        if (await openAny(new File([blob], name, { type: blob.type }))) Native.opened(token);
      } catch (e) { toast('Could not open file: ' + e.message, 5000); }
    };
    // Android back button: close whatever is open first; returns true if handled
    window.__nativeBack = () => {
      if (showChrome()) return true;
      if (mode === 'doc') return docs.dirty ? !confirm('You have unsaved changes. Exit anyway?') : false;
      if ($('sigDialog').open) { $('sigDialog').close(); return true; }
      if (goBack()) return true;
      if (activeEditor) { finishTextEdit(); return true; }
      if (S.tool !== 'select') { setTool('select'); return true; }
      if (matchMedia('(max-width: 700px)').matches && !$('sidebar').classList.contains('hidden')) { $('sidebar').classList.add('hidden'); return true; }
      if (S.dirty) return !confirm('You have unsaved changes. Exit anyway?');
      return false;
    };
    Native.ready();
  } else if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('sw.js').catch((e) => console.warn('SW registration failed', e));
  }
  updateButtons();
}

setup();
// expose for debugging / tests
window.__pdfStudio = { S, docs, openAny, openFile, appendFiles, buildPdf, setTool, setScale, pageAction, undo, redo };
