// Viewers/editors for everything that isn't a PDF: text & code, CSV, JSON, HTML, Markdown (editable),
// and Word / Excel / PowerPoint (read-only). Heavy libraries are loaded only when first needed.

const $ = (id) => document.getElementById(id);
const h = (tag, attrs = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const k in attrs) {
    if (k === 'class') e.className = attrs[k];
    else if (k === 'text') e.textContent = attrs[k];
    else if (k.startsWith('on')) e[k] = attrs[k];
    else e.setAttribute(k, attrs[k]);
  }
  for (const c of kids) if (c != null) e.append(c);
  return e;
};

// ---------------------------------------------------------------- file types
const LANG_BY_EXT = {
  js: 'javascript', mjs: 'javascript', cjs: 'javascript', jsx: 'jsx', ts: 'typescript', mts: 'typescript', tsx: 'tsx',
  py: 'python', pyw: 'python', c: 'cpp', h: 'cpp', cpp: 'cpp', cc: 'cpp', cxx: 'cpp', hpp: 'cpp', hh: 'cpp', ino: 'cpp',
  java: 'java', cs: 'csharp', kt: 'kotlin', kts: 'kotlin', scala: 'scala', dart: 'dart', swift: 'swift', go: 'go', rs: 'rust',
  css: 'css', scss: 'css', less: 'css', html: 'html', htm: 'html', xhtml: 'html', vue: 'html', svelte: 'html',
  xml: 'xml', svg: 'xml', xsl: 'xml', xslt: 'xml', plist: 'xml', xaml: 'xml', csproj: 'xml', kml: 'xml', gpx: 'xml',
  json: 'json', jsonc: 'json', geojson: 'json', webmanifest: 'json', ipynb: 'json', md: 'markdown', markdown: 'markdown',
  sql: 'sql', php: 'php', yaml: 'yaml', yml: 'yaml', sh: 'shell', bash: 'shell', zsh: 'shell', ksh: 'shell',
  toml: 'toml', ini: 'properties', cfg: 'properties', conf: 'properties', properties: 'properties', env: 'properties',
  rb: 'ruby', lua: 'lua', ps1: 'powershell', psm1: 'powershell', r: 'r', pl: 'perl', pm: 'perl', diff: 'diff', patch: 'diff',
  cmake: 'cmake',
};
const LANG_BY_NAME = { dockerfile: 'dockerfile', makefile: 'shell', 'cmakelists.txt': 'cmake', 'nginx.conf': 'nginx', '.bashrc': 'shell', '.zshrc': 'shell', '.env': 'properties' };
const MIME_BY_EXT = {
  txt: 'text/plain', csv: 'text/csv', tsv: 'text/tab-separated-values', json: 'application/json', html: 'text/html', htm: 'text/html',
  md: 'text/markdown', js: 'text/javascript', mjs: 'text/javascript', css: 'text/css', xml: 'application/xml', py: 'text/x-python',
  svg: 'image/svg+xml', yaml: 'application/yaml', yml: 'application/yaml',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
};
const extOf = (name) => { const m = /\.([^./\\]+)$/.exec(name || ''); return m ? m[1].toLowerCase() : ''; };
export const mimeFor = (name) => MIME_BY_EXT[extOf(name)] || 'text/plain';
const KIND_LABEL = { csv: 'CSV table', json: 'JSON', html: 'HTML', md: 'Markdown', text: 'Text', docx: 'Word document', xlsx: 'Excel workbook', pptx: 'PowerPoint',
  epub: 'EPUB e-book', fb2: 'FB2 e-book', mobi: 'Kindle e-book', cbz: 'Comic book' };
const BOOK_KINDS = ['epub', 'fb2', 'mobi', 'cbz'];

/** 'pdf' | 'docx' | 'xlsx' | 'pptx' | 'csv' | 'json' | 'html' | 'md' | 'text' | 'binary' | 'unsupported' */
export function detectKind(name, bytes) {
  const ext = extOf(name);
  const head = String.fromCharCode(...bytes.subarray(0, 5));
  if (ext === 'pdf' || head === '%PDF-') return 'pdf';
  const isZip = bytes[0] === 0x50 && bytes[1] === 0x4b;
  if (['docx', 'docm', 'dotx'].includes(ext)) return isZip ? 'docx' : 'unsupported';
  if (['xlsx', 'xlsm', 'xltx'].includes(ext)) return isZip ? 'xlsx' : 'unsupported';
  if (['pptx', 'pptm', 'potx', 'ppsx'].includes(ext)) return isZip ? 'pptx' : 'unsupported';
  if (['doc', 'xls', 'ppt'].includes(ext)) return 'unsupported';
  // e-books
  const at = (s, e) => String.fromCharCode(...bytes.subarray(s, e));
  if (ext === 'epub' || (isZip && at(30, 58) === 'mimetypeapplication/epub+zip')) return isZip ? 'epub' : 'unsupported';
  if (ext === 'fbz' || /\.fb2\.zip$/i.test(name || '')) return isZip ? 'fb2' : 'unsupported';
  if (ext === 'fb2' || (!isZip && /<FictionBook/.test(new TextDecoder('latin1').decode(bytes.subarray(0, 1024))))) return 'fb2';
  if (['mobi', 'azw', 'azw3', 'prc', 'pdb'].includes(ext) || ['BOOKMOBI', 'TEXtREAd'].includes(at(60, 68))) {
    return ['BOOKMOBI', 'TEXtREAd'].includes(at(60, 68)) ? 'mobi' : 'unsupported';
  }
  if (ext === 'cbz') return isZip ? 'cbz' : 'unsupported';
  if (['djvu', 'djv', 'cbr', 'cb7', 'kfx', 'lit', 'lrf', 'ibooks'].includes(ext)) return 'unsupported';
  if (looksBinary(bytes)) return 'binary';
  if (ext === 'csv' || ext === 'tsv') return 'csv';
  if (['json', 'jsonc', 'geojson', 'webmanifest', 'ipynb'].includes(ext)) return 'json';
  if (['html', 'htm', 'xhtml'].includes(ext)) return 'html';
  if (ext === 'md' || ext === 'markdown') return 'md';
  return 'text';
}
function looksBinary(bytes) {
  const n = Math.min(bytes.length, 8192);
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return false; // UTF-16 LE BOM
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return false; // UTF-16 BE BOM
  let control = 0;
  for (let i = 0; i < n; i++) {
    const b = bytes[i];
    if (b === 0) return true;
    if (b < 7 || (b > 13 && b < 32 && b !== 27)) control++;
  }
  return n > 0 && control / n > 0.02;
}

// ARMSCII-8: the old Armenian 8-bit encoding (TextDecoder doesn't know it). Bytes below 0xA0 are ASCII.
const ARMSCII_HIGH = [
  0x00a0, 0xfffd, 0x0587, 0x0589, 0x0029, 0x0028, 0x00bb, 0x00ab, 0x2014, 0x002e, 0x055d, 0x002c, 0x002d, 0x058a, 0x2026, 0x055c,
  0x055b, 0x055e, 0x0531, 0x0561, 0x0532, 0x0562, 0x0533, 0x0563, 0x0534, 0x0564, 0x0535, 0x0565, 0x0536, 0x0566, 0x0537, 0x0567,
  0x0538, 0x0568, 0x0539, 0x0569, 0x053a, 0x056a, 0x053b, 0x056b, 0x053c, 0x056c, 0x053d, 0x056d, 0x053e, 0x056e, 0x053f, 0x056f,
  0x0540, 0x0570, 0x0541, 0x0571, 0x0542, 0x0572, 0x0543, 0x0573, 0x0544, 0x0574, 0x0545, 0x0575, 0x0546, 0x0576, 0x0547, 0x0577,
  0x0548, 0x0578, 0x0549, 0x0579, 0x054a, 0x057a, 0x054b, 0x057b, 0x054c, 0x057c, 0x054d, 0x057d, 0x054e, 0x057e, 0x054f, 0x057f,
  0x0550, 0x0580, 0x0551, 0x0581, 0x0552, 0x0582, 0x0553, 0x0583, 0x0554, 0x0584, 0x0555, 0x0585, 0x0556, 0x0586, 0x055a, 0xfffd,
];
function decodeArmscii(bytes) {
  const codes = new Uint16Array(bytes.length);
  for (let i = 0; i < bytes.length; i++) codes[i] = bytes[i] < 0xa0 ? bytes[i] : ARMSCII_HIGH[bytes[i] - 0xa0];
  let out = '';
  for (let i = 0; i < codes.length; i += 0x8000) out += String.fromCharCode.apply(null, codes.subarray(i, i + 0x8000));
  return out;
}
export const ENCODINGS = ['UTF-8', 'Windows-1251', 'ARMSCII-8', 'Windows-1252', 'UTF-16LE', 'UTF-16BE', 'KOI8-R', 'ISO-8859-1'];
function decodeAs(bytes, enc) {
  if (enc === 'ARMSCII-8') return decodeArmscii(bytes);
  return new TextDecoder(enc.toLowerCase()).decode(bytes);
}

// Decode text: BOM → UTF-8 → (invalid) ARMSCII-8 if it looks Armenian, Windows-1251 if it looks Cyrillic, else Windows-1252.
// `forced` picks an encoding by hand (from the encoding menu).
function decodeText(bytes, forced) {
  if (forced) {
    let b = bytes, bom = false;
    if (forced === 'UTF-8' && b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) { b = b.subarray(3); bom = true; }
    if (forced.startsWith('UTF-16') && ((b[0] === 0xff && b[1] === 0xfe) || (b[0] === 0xfe && b[1] === 0xff))) { b = b.subarray(2); bom = true; }
    return { text: decodeAs(b, forced), encoding: forced, bom };
  }
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return { text: new TextDecoder('utf-8').decode(bytes.subarray(3)), encoding: 'UTF-8', bom: true };
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return { text: new TextDecoder('utf-16le').decode(bytes.subarray(2)), encoding: 'UTF-16', bom: true };
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return { text: new TextDecoder('utf-16be').decode(bytes.subarray(2)), encoding: 'UTF-16', bom: true };
  try { return { text: new TextDecoder('utf-8', { fatal: true }).decode(bytes), encoding: 'UTF-8', bom: false }; } catch { /* not UTF-8 */ }
  // In ARMSCII-8 the very common letters ա բ գ դ ե զ է (and capitals) sit in 0xB2–0xBF, a range that is rare in Windows-1251 text.
  let high = 0, armLow = 0;
  for (const b of bytes) { if (b >= 0xa0) { high++; if (b >= 0xb2 && b <= 0xbf) armLow++; } }
  if (high > 0 && armLow / high > 0.18) return { text: decodeArmscii(bytes), encoding: 'ARMSCII-8', bom: false };
  const cyr = new TextDecoder('windows-1251').decode(bytes);
  const letters = (cyr.match(/[Ѐ-ӿ]/g) || []).length;
  if (letters > cyr.length * 0.1) return { text: cyr, encoding: 'Windows-1251', bom: false };
  return { text: new TextDecoder('windows-1252').decode(bytes), encoding: 'Windows-1252', bom: false };
}

// ---------------------------------------------------------------- lazy libraries
const loaded = {};
function loadScript(src) {
  return (loaded[src] ||= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src;
    s.onload = resolve;
    s.onerror = () => reject(new Error('Could not load ' + src));
    document.head.append(s);
  }));
}
const loadCM = () => (loaded.cm ||= import('./vendor/codemirror.min.mjs'));
const loadPurify = () => loadScript('vendor/purify.min.js').then(() => window.DOMPurify);
const loadZip = () => loadScript('vendor/jszip.min.js').then(() => window.JSZip);

// ---------------------------------------------------------------- the viewer
export { loadScript };

export function createDocs({ toast, onDirtyChange, onConvert }) {
  const D = {
    open: false, name: '', kind: '', bytes: null, editable: false, dirty: false,
    text: '', encoding: 'UTF-8', bom: false, lineSep: '\n',
    view: '', views: [], cm: null, cmComps: null, wrap: true, zoom: 1,
    csv: null, // { rows, delim, dirty }
    search: { q: '', idx: -1 },
    cleanup: [],
  };
  const body = $('docBody');
  const bar = $('docBar');

  function setDirty(v) {
    if (D.dirty === v) return;
    D.dirty = v;
    onDirtyChange?.(v);
  }

  async function open(file, bytes, kind) {
    close();
    Object.assign(D, { open: true, name: file.name, kind, bytes, dirty: false, csv: null, view: '', extraBar: null, resumed: false, search: { q: '', idx: -1 } });
    D.editable = ['text', 'csv', 'json', 'html', 'md'].includes(kind);
    if (D.editable) {
      const dec = decodeText(bytes);
      D.text = dec.text; D.encoding = dec.encoding; D.bom = dec.bom;
      D.lineSep = /\r\n/.test(D.text) && !/[^\r]\n/.test(D.text) ? '\r\n' : '\n';
    }
    D.views = { csv: ['Table', 'Text'], json: ['Tree', 'Text'], html: ['Preview', 'Source'], md: ['Preview', 'Source'] }[kind] || [];
    const startView = { csv: 'Table', json: 'Tree', html: 'Preview', md: 'Preview' }[kind] || 'Text';
    body.textContent = '';
    body.className = 'doc-body kind-' + kind;
    body.style.setProperty('--doc-zoom', D.zoom);
    if (kind === 'docx') await renderDocx();
    else if (kind === 'xlsx') await renderXlsx();
    else if (kind === 'pptx') await renderPptx();
    else if (BOOK_KINDS.includes(kind)) await renderBook();
    else await showView(startView);
    renderBar();
    return true;
  }

  function close() {
    for (const fn of D.cleanup) try { fn(); } catch { /* ignore */ }
    D.cleanup = [];
    D.cm?.destroy();
    D.cm = null;
    D.open = false;
    body.textContent = '';
    bar.textContent = '';
    clearHighlights();
  }

  // ---- toolbar strip above the document
  function renderBar() {
    bar.textContent = '';
    bar.append(h('span', { class: 'doc-name', text: D.name, title: D.name }));
    bar.append(h('span', { class: 'doc-kind', text: KIND_LABEL[D.kind] + (D.editable ? '' : ' · read-only') }));
    if (D.editable) {
      const sel = h('select', { class: 'enc', title: 'Text encoding: pick another one if letters look wrong', 'aria-label': 'Text encoding' });
      for (const e of ENCODINGS) sel.append(h('option', { value: e, text: e }));
      sel.value = D.encoding;
      sel.onchange = () => reencode(sel.value);
      bar.append(sel);
    }
    if (D.views.length) {
      const seg = h('div', { class: 'seg', role: 'tablist' });
      for (const v of D.views) seg.append(h('button', { text: v, class: v === D.view ? 'active' : '', onclick: () => showView(v).then(renderBar) }));
      bar.append(seg);
    }
    if (D.view === 'Text' || D.view === 'Source') {
      bar.append(h('button', { text: 'Wrap', class: 'small' + (D.wrap ? ' active' : ''), title: 'Wrap long lines', onclick: toggleWrap }));
      if (D.kind === 'json') bar.append(h('button', { text: 'Format', class: 'small', title: 'Pretty-print JSON', onclick: formatJson }));
    }
    if (D.extraBar) bar.append(D.extraBar);
    if (onConvert) bar.append(h('button', { text: 'Convert to PDF', class: 'small convert', title: 'Make a PDF of this file and open it, ready to annotate, sign or save', onclick: onConvert }));
  }

  // re-read the file with another encoding (when auto-detection guessed wrong)
  async function reencode(enc) {
    if (D.dirty && !confirm('Changing the encoding reloads the file and discards your edits. Continue?')) { renderBar(); return; }
    const dec = decodeText(D.bytes, enc);
    Object.assign(D, { text: dec.text, encoding: dec.encoding, bom: dec.bom, csv: null });
    D.cm?.destroy(); D.cm = null;
    const v = D.view; D.view = '';
    body.textContent = '';
    await showView(v);
    setDirty(false);
    renderBar();
    toast('Showing as ' + enc);
  }

  // current text, whichever view holds the latest edits
  function getText() {
    if (D.cm) D.text = D.cm.state.doc.toString();
    else if (D.csv?.dirty) { D.text = serializeCsv(D.csv.rows, D.csv.delim, D.lineSep); D.csv.dirty = false; }
    return D.text;
  }

  async function showView(v) {
    if (D.view === v && body.childElementCount) return;
    getText();
    D.cm?.destroy();
    D.cm = null;
    clearHighlights();
    body.textContent = '';
    D.view = v;
    D.extraBar = null;
    $('docView').querySelector('.book-toc')?.remove();
    try {
      if (v === 'Text' || v === 'Source') await renderEditor();
      else if (v === 'Table') renderCsvTable();
      else if (v === 'Tree') renderJsonTree();
      else if (v === 'Preview' && D.kind === 'html') renderHtmlPreview();
      else if (v === 'Preview' && D.kind === 'md') await renderMarkdown();
    } catch (e) {
      console.error(e);
      body.append(h('div', { class: 'doc-error', text: 'Could not show this view: ' + e.message }));
    }
  }

  // ---- text / code editor (CodeMirror 6)
  async function renderEditor() {
    const CM = await loadCM();
    const ext = extOf(D.name);
    const lang = LANG_BY_NAME[D.name.toLowerCase()] || LANG_BY_EXT[ext] || ({ csv: null, json: 'json', html: 'html', md: 'markdown' }[D.kind]);
    const wrapC = new CM.Compartment();
    const extensions = [
      CM.basicSetup,
      wrapC.of(D.wrap ? CM.EditorView.lineWrapping : []),
      CM.EditorView.updateListener.of((u) => { if (u.docChanged) setDirty(true); }),
      CM.EditorView.contentAttributes.of({ autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false' }),
    ];
    if (D.lineSep === '\r\n') extensions.push(CM.EditorState.lineSeparator.of('\r\n'));
    if (lang && CM.languages[lang]) extensions.push(CM.languages[lang]());
    const host = h('div', { class: 'cm-host' });
    body.append(host);
    D.cm = new CM.EditorView({ state: CM.EditorState.create({ doc: D.text, extensions }), parent: host });
    D.cmApi = CM;
    D.cmWrap = wrapC;
    if (D.kind === 'md') {
      // headings are read when the button is pressed, so the list follows your edits
      D.extraBar = h('button', { class: 'small', text: 'Contents', title: 'Headings in this document', onclick: () => {
        const items = markdownHeadings(D.cm.state.doc).map((hd) => ({ label: hd.label, level: hd.level, children: [], go: () => {
          const pos = D.cm.state.doc.line(hd.line).from;
          D.cm.dispatch({ selection: { anchor: pos }, effects: CM.EditorView.scrollIntoView(pos, { y: 'start', yMargin: 8 }) });
        } }));
        if (!items.length) { toast('No #, ## or ### headings in this document'); return; }
        toggleToc(items, null);
      } });
    }
  }
  function toggleWrap() {
    D.wrap = !D.wrap;
    if (D.cm) D.cm.dispatch({ effects: D.cmWrap.reconfigure(D.wrap ? D.cmApi.EditorView.lineWrapping : []) });
    renderBar();
  }
  function formatJson() {
    try {
      const pretty = JSON.stringify(JSON.parse(getText()), null, 2);
      D.cm.dispatch({ changes: { from: 0, to: D.cm.state.doc.length, insert: pretty } });
      toast('Formatted');
    } catch (e) { toast('Not valid JSON: ' + e.message, 5000); }
  }

  // ---- CSV table
  function renderCsvTable() {
    const text = getText();
    if (!D.csv) {
      const delim = D.name.toLowerCase().endsWith('.tsv') ? '\t' : detectDelimiter(text);
      D.csv = { rows: parseCsv(text, delim), delim, dirty: false };
    } else if (!D.csv.dirty) {
      D.csv.rows = parseCsv(text, D.csv.delim);
    }
    const rows = D.csv.rows;
    const cols = Math.max(1, ...rows.slice(0, 5000).map((r) => r.length));
    const wrap = h('div', { class: 'sheet-wrap' });
    const table = h('table', { class: 'sheet csv' });
    const thead = h('thead');
    const hr = h('tr', {}, h('th', { class: 'rownum' }));
    for (let c = 0; c < cols; c++) hr.append(h('th', { text: colName(c) }));
    thead.append(hr);
    const tbody = h('tbody');
    table.append(thead, tbody);
    wrap.append(table);
    body.append(wrap);
    let shown = 0;
    const more = h('button', { class: 'more', onclick: () => addRows() });
    const addRows = () => {
      const end = Math.min(rows.length, shown + 500);
      const frag = document.createDocumentFragment();
      for (let r = shown; r < end; r++) {
        const tr = h('tr', { class: r === 0 ? 'header-row' : '' }, h('td', { class: 'rownum', text: String(r + 1) }));
        for (let c = 0; c < cols; c++) {
          const td = h('td', { 'data-r': r, 'data-c': c });
          td.textContent = rows[r][c] ?? '';
          try { td.contentEditable = 'plaintext-only'; } catch { td.contentEditable = 'true'; } // older Firefox
          tr.append(td);
        }
        frag.append(tr);
      }
      tbody.append(frag);
      shown = end;
      more.textContent = `Show more rows (${shown} of ${rows.length})`;
      more.hidden = shown >= rows.length;
    };
    tbody.addEventListener('input', (e) => {
      const td = e.target.closest('td[data-r]');
      if (!td) return;
      const r = +td.dataset.r, c = +td.dataset.c;
      while (rows[r].length <= c) rows[r].push('');
      rows[r][c] = td.textContent;
      D.csv.dirty = true;
      setDirty(true);
    });
    wrap.append(more);
    addRows();
    D.extraBar = h('span', { class: 'doc-kind', text: `${rows.length} rows · delimiter "${D.csv.delim === '\t' ? 'Tab' : D.csv.delim}"` });
  }

  // ---- JSON tree
  function renderJsonTree() {
    let data;
    try { data = JSON.parse(getText()); } catch (e) {
      body.append(h('div', { class: 'doc-error', text: 'This JSON has an error, so the tree view is not available: ' + e.message + '. Switch to Text to fix it.' }));
      return;
    }
    const root = h('div', { class: 'json-tree' });
    root.append(jsonNode(null, data, 0));
    body.append(root);
  }
  function jsonValue(v) {
    if (v === null) return h('span', { class: 'j-null', text: 'null' });
    if (typeof v === 'string') return h('span', { class: 'j-str', text: JSON.stringify(v) });
    if (typeof v === 'number') return h('span', { class: 'j-num', text: String(v) });
    if (typeof v === 'boolean') return h('span', { class: 'j-bool', text: String(v) });
    return h('span', { text: String(v) });
  }
  function jsonNode(key, v, depth) {
    const label = key === null ? null : h('span', { class: 'j-key', text: (typeof key === 'number' ? key : JSON.stringify(key)) + ': ' });
    if (v === null || typeof v !== 'object') return h('div', { class: 'j-leaf' }, label, jsonValue(v));
    const isArr = Array.isArray(v);
    const keys = isArr ? v.map((_, i) => i) : Object.keys(v);
    const det = h('details');
    const summary = h('summary', {}, label, h('span', { class: 'j-meta', text: isArr ? `[ ${keys.length} items ]` : `{ ${keys.length} keys }` }));
    det.append(summary);
    let rendered = 0;
    const kids = h('div', { class: 'j-kids' });
    det.append(kids);
    const renderMore = () => {
      const end = Math.min(keys.length, rendered + 300);
      for (let i = rendered; i < end; i++) kids.append(jsonNode(keys[i], v[keys[i]], depth + 1));
      rendered = end;
      if (rendered < keys.length) {
        const btn = h('button', { class: 'more small', text: `Show more (${rendered} of ${keys.length})`, onclick: () => { btn.remove(); renderMore(); } });
        kids.append(btn);
      }
    };
    det.addEventListener('toggle', () => { if (det.open && !rendered) renderMore(); });
    if (depth < 1 || (depth < 2 && keys.length < 20)) det.open = true;
    if (det.open) renderMore();
    return det;
  }

  // ---- HTML & Markdown previews
  function renderHtmlPreview() {
    const frame = h('iframe', { class: 'html-preview', sandbox: '', title: 'Page preview' });
    frame.srcdoc = getText(); // sandbox without allow-scripts: scripts and forms don't run
    body.append(frame);
  }
  async function renderMarkdown() {
    const [purify] = await Promise.all([loadPurify(), loadScript('vendor/marked.min.js')]);
    const html = window.marked.parse(stripFrontMatter(getText()), { gfm: true, breaks: false });
    const div = h('article', { class: 'md-body doc-page' });
    div.innerHTML = purify.sanitize(html);
    // heading ids like GitHub's ("## Installation" → #installation), so [links](#installation) work
    const used = new Map();
    const toc = [];
    for (const hd of div.querySelectorAll('h1, h2, h3, h4, h5, h6')) {
      const base = slugify(hd.textContent) || 'section';
      const n = used.get(base) || 0;
      used.set(base, n + 1);
      hd.id = n ? `${base}-${n}` : base;
      const level = +hd.tagName[1];
      if (level <= 3) toc.push({ label: hd.textContent.trim().replace(/\s+/g, ' '), href: '#' + hd.id, level, children: [] });
    }
    externalLinks(div);
    div.addEventListener('click', (e) => {
      const a = e.target.closest('a[href^="#"]');
      if (!a) return;
      e.preventDefault();
      jumpToAnchor(div, a.getAttribute('href').slice(1));
    });
    if (toc.length) D.extraBar = h('button', { class: 'small', text: 'Contents', title: 'Headings in this document', onclick: () => toggleToc(toc, div) });
    body.append(div);
  }
  // "#Installation", "#installation", "#my%20heading" or an <a name>: find it and scroll there
  function jumpToAnchor(root, frag) {
    let name = frag;
    try { name = decodeURIComponent(frag); } catch { /* keep as is */ }
    const tries = [name, slugify(name), name.toLowerCase()];
    let target = null;
    for (const t of tries) {
      if (!t) continue;
      target = root.querySelector('#' + CSS.escape(t)) || root.querySelector(`[name="${CSS.escape(t)}"]`);
      if (target) break;
    }
    if (target) target.scrollIntoView({ block: 'start' });
    else toast(`There's no "${name}" heading in this document`);
  }
  function externalLinks(root) {
    root.querySelectorAll('a[href]').forEach((a) => {
      const href = a.getAttribute('href');
      if (href.startsWith('#')) return;
      if (/^(https?|mailto|tel):/i.test(href)) {
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        return;
      }
      // a link to another file (e.g. docs/setup.md): it can't be followed from here, and on Android
      // it would replace the app with an empty page
      a.addEventListener('click', (e) => { e.preventDefault(); toast(`"${href}" is another file. Open it with Open.`, 5000); });
    });
  }

  // ---- Word (.docx) via mammoth
  async function renderDocx() {
    const [purify] = await Promise.all([loadPurify(), loadScript('vendor/mammoth.browser.min.js')]);
    const result = await window.mammoth.convertToHtml(
      { arrayBuffer: D.bytes.buffer.slice(D.bytes.byteOffset, D.bytes.byteOffset + D.bytes.byteLength) },
      { styleMap: ["p[style-name='Title'] => h1.doc-title:fresh", "p[style-name='Subtitle'] => p.doc-subtitle:fresh"] });
    const div = h('article', { class: 'docx-body doc-page' });
    div.innerHTML = purify.sanitize(result.value);
    externalLinks(div);
    if (!div.textContent.trim() && !div.querySelector('img')) div.append(h('p', { class: 'doc-error', text: 'This document appears to be empty.' }));
    body.append(div);
  }

  // ---- e-books (EPUB, FB2, Kindle, comics): one scrolling column of chapters with a Contents panel
  async function renderBook() {
    const [purify, JSZip, books] = await Promise.all([loadPurify(), loadZip(), import('./books.js')]);
    let book;
    if (D.kind === 'epub') book = await books.readEpub(D.bytes, JSZip);
    else if (D.kind === 'mobi') book = books.readMobi(D.bytes);
    else if (D.kind === 'cbz') book = await books.readCbz(await JSZip.loadAsync(D.bytes), D.name);
    else {
      let b = D.bytes;
      if (b[0] === 0x50 && b[1] === 0x4b) {
        const z = await JSZip.loadAsync(b);
        const f = Object.values(z.files).find((x) => /\.fb2$/i.test(x.name));
        if (!f) throw new Error('No .fb2 book inside this archive.');
        b = await f.async('uint8array');
      }
      book = books.readFb2(b);
    }
    const art = h('article', { class: 'doc-page book' + (D.kind === 'cbz' ? ' comic-book' : '') });
    if ((book.title || book.author) && D.kind !== 'cbz') {
      art.append(h('header', { class: 'book-head' }, book.title ? h('h1', { text: book.title }) : null, book.author ? h('p', { class: 'book-author', text: book.author }) : null));
    }
    const cfg = { RETURN_DOM_FRAGMENT: true, FORBID_TAGS: ['style', 'link', 'form', 'input', 'button', 'textarea', 'select', 'iframe', 'object', 'embed', 'video', 'audio'] };
    for (const ch of book.chapters) {
      const sec = h('section', { class: 'chapter', id: ch.id });
      sec.append(purify.sanitize(ch.node, cfg));
      art.append(sec);
    }
    body.append(art);
    // pictures (after sanitizing, so their blob: addresses aren't stripped)
    const urls = new Map();
    D.cleanup.push(() => urls.forEach((u) => URL.revokeObjectURL(u)));
    for (const el of art.querySelectorAll('[data-res]')) {
      const key = el.getAttribute('data-res');
      if (!urls.has(key)) {
        const res = await book.getResource(key).catch(() => null);
        urls.set(key, res ? URL.createObjectURL(new Blob([res.data], { type: res.type })) : null);
      }
      const url = urls.get(key);
      if (url && el.tagName === 'IMG') { el.src = url; el.loading = 'lazy'; el.decoding = 'async'; }
    }
    // links: inside the book scroll there; web links open in the browser
    externalLinks(art);
    art.addEventListener('click', (e) => {
      const a = e.target.closest('a[href^="#"]');
      if (!a) return;
      e.preventDefault();
      const target = art.querySelector('#' + CSS.escape(decodeURIComponent(a.getAttribute('href').slice(1))));
      target?.scrollIntoView({ block: 'start' });
    });
    // contents: the book's own, else built from its headings
    let toc = book.toc.filter((t) => t.href || t.children.length);
    // Kindle (MOBI) books: read the chapter list from the book's own contents page
    const inBook = toc.length === 1 && toc[0].label.startsWith('Table of contents (in the book)') && art.querySelector(toc[0].href.replace(/^#/, '#' + '').replace(/^#(.*)$/, (m, id) => '#' + CSS.escape(id)));
    if (inBook) {
      const found = [];
      const walker = document.createTreeWalker(art, NodeFilter.SHOW_ELEMENT);
      walker.currentNode = inBook;
      for (let el = walker.nextNode(); el && found.length < 500; el = walker.nextNode()) {
        if (el.classList.contains('pagebreak') && found.length) break;
        if (el.tagName === 'A' && /^#filepos/.test(el.getAttribute('href') || '') && el.textContent.trim()) {
          found.push({ label: el.textContent.trim().replace(/\s+/g, ' '), href: el.getAttribute('href'), children: [] });
        }
      }
      if (found.length >= 2) toc = found;
    }
    if (toc.length < 2) {
      const heads = [...art.querySelectorAll('.chapter h1, .chapter h2, .chapter h3')].slice(0, 400);
      if (heads.length >= 2) {
        toc = heads.map((el, i) => {
          if (!el.id) el.id = 'h-' + i;
          return { label: el.textContent.trim().replace(/\s+/g, ' ').slice(0, 120), href: '#' + el.id, children: [], level: +el.tagName[1] };
        }).filter((t) => t.label);
      }
    }
    if (toc.length < 2) {
      // last resort: short paragraphs that are entirely bold usually are chapter titles
      const bolds = [...art.querySelectorAll('.chapter p')].filter((p) => {
        const t = p.textContent.trim();
        return t && t.length < 90 && p.children.length === 1 && /^(STRONG|B)$/.test(p.children[0].tagName) && p.children[0].textContent.trim() === t;
      }).slice(0, 400);
      if (bolds.length >= 2) toc = bolds.map((p, i) => { if (!p.id) p.id = 'b-' + i; return { label: p.textContent.trim(), href: '#' + p.id, children: [] }; });
    }
    if (toc.length) D.extraBar = h('button', { class: 'small', text: 'Contents', title: 'Table of contents', onclick: () => toggleToc(toc, art) });
    rememberPosition();
  }
  function toggleToc(toc, art) {
    const view = $('docView');
    let panel = view.querySelector('.book-toc');
    if (panel) { panel.remove(); return; }
    panel = h('nav', { class: 'book-toc', 'aria-label': 'Table of contents' });
    panel.style.top = bar.offsetHeight + 'px';
    const build = (items) => {
      const ul = h('ul');
      for (const it of items) {
        const li = h('li');
        const btn = h('button', { text: it.label, class: it.level ? 'lvl' + it.level : '' });
        btn.onclick = () => {
          if (it.go) it.go();
          else {
            const target = it.href && art?.querySelector('#' + CSS.escape(it.href.slice(1)));
            if (target) target.scrollIntoView({ block: 'start' });
          }
          if (matchMedia('(max-width: 700px)').matches) panel.remove();
        };
        if (!it.href && !it.go) btn.disabled = true;
        li.append(btn);
        if (it.children?.length) li.append(build(it.children));
        ul.append(li);
      }
      return ul;
    };
    panel.append(h('div', { class: 'book-toc-head' }, h('strong', { text: 'Contents' }), h('button', { class: 'small', text: '✕', 'aria-label': 'Close', onclick: () => panel.remove() })), build(toc));
    view.append(panel);
    D.cleanup.push(() => panel.remove());
  }
  // remember where you stopped reading each book (stored on this device only)
  function rememberPosition() {
    const key = 'pdfstudio:pos:' + D.name + ':' + D.bytes.length;
    let saved = 0;
    try { saved = parseFloat(localStorage.getItem(key)) || 0; } catch { /* storage unavailable */ }
    const restore = () => { body.scrollTop = saved * body.scrollHeight; };
    D.resumed = saved > 0.002;
    if (D.resumed) {
      restore();
      setTimeout(restore, 400);
    }
    let t;
    const onScroll = () => {
      clearTimeout(t);
      t = setTimeout(() => { try { localStorage.setItem(key, String(body.scrollTop / Math.max(1, body.scrollHeight))); } catch { /* ignore */ } }, 400);
    };
    body.addEventListener('scroll', onScroll);
    D.cleanup.push(() => body.removeEventListener('scroll', onScroll));
  }

  // ---- Excel (.xlsx): small reader built on JSZip
  async function renderXlsx() {
    const JSZip = await loadZip();
    const zip = await JSZip.loadAsync(D.bytes);
    const wb = await readWorkbook(zip);
    D.xlsx = { zip, wb };
    if (!wb.sheets.length) { body.append(h('div', { class: 'doc-error', text: 'No sheets found in this workbook.' })); return; }
    const tabs = h('div', { class: 'sheet-tabs' });
    const holder = h('div', { class: 'sheet-holder' });
    body.append(holder);
    const show = async (i) => {
      tabs.querySelectorAll('button').forEach((b, k) => b.classList.toggle('active', k === i));
      holder.textContent = '';
      clearHighlights();
      holder.append(h('div', { class: 'doc-loading', text: 'Loading sheet…' }));
      const sheet = await readSheet(zip, wb, wb.sheets[i]);
      holder.textContent = '';
      holder.append(renderSheetTable(sheet));
    };
    wb.sheets.forEach((s, i) => tabs.append(h('button', { text: s.name, onclick: () => show(i) })));
    D.extraBar = tabs;
    await show(0);
  }
  function renderSheetTable(sheet) {
    const wrap = h('div', { class: 'sheet-wrap' });
    if (!sheet.maxRow) { wrap.append(h('div', { class: 'doc-error', text: 'This sheet is empty.' })); return wrap; }
    const table = h('table', { class: 'sheet' });
    const hr = h('tr', {}, h('th', { class: 'rownum' }));
    for (let c = 0; c <= sheet.maxCol; c++) hr.append(h('th', { text: colName(c) }));
    const tbody = h('tbody');
    table.append(h('thead', {}, hr), tbody);
    wrap.append(table);
    let shown = 0;
    const more = h('button', { class: 'more' });
    const addRows = () => {
      const end = Math.min(sheet.maxRow + 1, shown + 500);
      const frag = document.createDocumentFragment();
      for (let r = shown; r < end; r++) {
        const tr = h('tr', {}, h('td', { class: 'rownum', text: String(r + 1) }));
        for (let c = 0; c <= sheet.maxCol; c++) {
          const key = r + ':' + c;
          if (sheet.covered.has(key)) continue;
          const cell = sheet.cells.get(key);
          const td = h('td');
          if (cell) {
            td.textContent = cell.text;
            if (cell.num) td.className = 'num';
            if (cell.formula) td.title = '=' + cell.formula;
          }
          const span = sheet.merges.get(key);
          if (span) { if (span.rows > 1) td.rowSpan = span.rows; if (span.cols > 1) td.colSpan = span.cols; }
          tr.append(td);
        }
        frag.append(tr);
      }
      tbody.append(frag);
      shown = end;
      more.textContent = `Show more rows (${shown} of ${sheet.maxRow + 1})`;
      more.hidden = shown > sheet.maxRow;
    };
    more.onclick = addRows;
    wrap.append(more);
    addRows();
    return wrap;
  }

  // ---- PowerPoint (.pptx): positioned shapes, text and pictures
  async function renderPptx() {
    const JSZip = await loadZip();
    const zip = await JSZip.loadAsync(D.bytes);
    const deck = await readPresentation(zip);
    D.deck = deck;
    const urls = [];
    D.cleanup.push(() => urls.forEach((u) => URL.revokeObjectURL(u)));
    const list = h('div', { class: 'slides' });
    body.append(list);
    for (let i = 0; i < deck.slides.length; i++) {
      const slide = await readSlide(zip, deck, deck.slides[i], urls);
      const el = h('div', { class: 'slide', style: `aspect-ratio:${deck.cx}/${deck.cy};--sw:${deck.cx / 12700}` });
      if (slide.bg) el.style.background = slide.bg;
      for (const s of slide.shapes) el.append(s);
      list.append(h('div', { class: 'slide-label', text: `Slide ${i + 1}` }), el);
    }
    if (!deck.slides.length) body.append(h('div', { class: 'doc-error', text: 'No slides found.' }));
  }

  // ---- find
  function clearHighlights() {
    if (window.CSS?.highlights) { CSS.highlights.delete('doc-find'); CSS.highlights.delete('doc-find-current'); }
  }
  function find(q) {
    q = (q || '').trim();
    if (!q) { clearHighlights(); return; }
    if (D.cm) {
      const CM = D.cmApi;
      D.cm.dispatch({ effects: CM.setSearchQuery.of(new CM.SearchQuery({ search: q, caseSensitive: false })) });
      const before = D.cm.state.selection.main.head;
      CM.findNext(D.cm);
      const sel = D.cm.state.selection.main;
      if (sel.empty || D.cm.state.sliceDoc(sel.from, sel.to).toLowerCase() !== q.toLowerCase()) toast(`"${q}" not found`);
      else if (sel.from < before) toast('Search wrapped to the top');
      return;
    }
    // search the rendered document
    const ranges = [];
    const ql = q.toLowerCase();
    const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const t = n.data.toLowerCase();
      for (let i = t.indexOf(ql); i >= 0; i = t.indexOf(ql, i + ql.length)) {
        const r = new Range();
        r.setStart(n, i); r.setEnd(n, i + q.length);
        ranges.push(r);
      }
    }
    if (!ranges.length) {
      clearHighlights();
      toast(D.kind === 'html' && D.view === 'Preview' ? 'Switch to Source to search this page' : `"${q}" not found`);
      return;
    }
    if (q !== D.search.q) D.search = { q, idx: -1 };
    D.search.idx = (D.search.idx + 1) % ranges.length;
    const cur = ranges[D.search.idx];
    if (window.CSS?.highlights && window.Highlight) {
      CSS.highlights.set('doc-find', new Highlight(...ranges));
      CSS.highlights.set('doc-find-current', new Highlight(cur));
    }
    cur.startContainer.parentElement?.scrollIntoView({ block: 'center', inline: 'nearest' });
    toast(`${D.search.idx + 1} of ${ranges.length} — press Enter for next`);
  }

  // ---- zoom
  function zoom(dir) {
    D.zoom = dir === 0 ? 1 : Math.max(0.5, Math.min(3, D.zoom * (dir > 0 ? 1.15 : 1 / 1.15)));
    body.style.setProperty('--doc-zoom', D.zoom);
    D.cm?.requestMeasure();
    return D.zoom;
  }

  // ---- save
  function getSaveData() {
    if (!D.editable) return { bytes: D.bytes, mime: mimeFor(D.name), name: D.name, original: true };
    let text = getText();
    if (D.lineSep === '\r\n' && !D.cm) text = text.replace(/\r?\n/g, '\r\n');
    const enc = new TextEncoder().encode(text);
    const bytes = D.bom ? new Uint8Array([0xef, 0xbb, 0xbf, ...enc]) : enc;
    return { bytes, mime: mimeFor(D.name), name: D.name, original: false, converted: D.encoding !== 'UTF-8' };
  }
  function markSaved(name) {
    if (name) D.name = name;
    D.bytes = getSaveData().bytes;
    setDirty(false);
    renderBar();
  }

  // ---- Convert to PDF: build a clean, print-style copy of the content, then hand it to topdf.js
  async function exportPdf(onProgress) {
    const [conv] = await Promise.all([import('./topdf.js'), loadScript('vendor/fontkit.umd.min.js')]);
    const title = D.name.replace(/\.[^.]+$/, '');
    if (D.kind === 'pptx') {
      const slides = [...body.querySelectorAll('.slide')].map((el) => el.cloneNode(true));
      if (!slides.length) throw new Error('No slides to convert');
      return conv.slidesToPdf(slides, D.deck.cx / 12700, D.deck.cy / 12700, title, onProgress);
    }
    const box = h('div', { class: 'pdf-export' });
    const text = D.editable ? getText() : '';
    if (D.kind === 'text' || (D.kind === 'json' && D.view === 'Text') || ((D.kind === 'html' || D.kind === 'md') && D.view === 'Source')) {
      box.append(h('pre', { class: 'plain', text }));
    } else if (D.kind === 'json') {
      let pretty = text;
      try { pretty = JSON.stringify(JSON.parse(text), null, 2); } catch { /* keep as is */ }
      box.append(h('pre', { class: 'plain', text: pretty }));
    } else if (D.kind === 'csv') {
      if (D.view === 'Text') box.append(h('pre', { class: 'plain', text }));
      else {
        const delim = D.csv?.delim || (D.name.toLowerCase().endsWith('.tsv') ? '\t' : detectDelimiter(text));
        box.append(gridTable(parseCsv(text, delim), true));
      }
    } else if (D.kind === 'md') {
      const [purify] = await Promise.all([loadPurify(), loadScript('vendor/marked.min.js')]);
      const art = h('article', { class: 'doc-page' });
      art.innerHTML = purify.sanitize(window.marked.parse(stripFrontMatter(text), { gfm: true }));
      box.append(art);
    } else if (D.kind === 'html') {
      const purify = await loadPurify();
      const art = h('article', { class: 'doc-page' });
      art.innerHTML = purify.sanitize(text, { FORBID_TAGS: ['style', 'link', 'form', 'input', 'button', 'iframe', 'video', 'audio'] });
      box.append(art);
    } else if (BOOK_KINDS.includes(D.kind)) {
      const art = body.querySelector('article.book');
      if (art) box.append(art.cloneNode(true));
    } else if (D.kind === 'docx') {
      const art = body.querySelector('article');
      if (art) box.append(art.cloneNode(true));
    } else if (D.kind === 'xlsx') {
      const { zip, wb } = D.xlsx;
      for (let i = 0; i < wb.sheets.length; i++) {
        onProgress?.(`Reading sheet ${i + 1} of ${wb.sheets.length}…`);
        const sheet = await readSheet(zip, wb, wb.sheets[i]);
        if (i) box.append(h('div', { class: 'pdf-break' }));
        box.append(h('h2', { class: 'sheet-name', text: wb.sheets[i].name }));
        if (sheet.maxRow < 0) { box.append(h('p', { text: '(empty sheet)' })); continue; }
        const rows = [];
        for (let r = 0; r <= Math.min(sheet.maxRow, 20000); r++) {
          const row = [];
          for (let c = 0; c <= sheet.maxCol; c++) row.push(sheet.cells.get(r + ':' + c) || null);
          rows.push(row);
        }
        box.append(gridTable(rows, false, sheet));
      }
    }
    // list markers aren't part of the text, so write them out
    for (const list of box.querySelectorAll('ul, ol')) {
      let n = +(list.getAttribute('start') || 1);
      for (const li of [...list.children].filter((c) => c.tagName === 'LI')) {
        li.prepend(h('span', { class: 'bullet-mark', text: list.tagName === 'OL' ? `${n++}.` : '•' }));
      }
    }
    return conv.flowToPdf(box, title, onProgress);
  }
  // rows of strings (CSV) or of {text, num} cells (Excel) → bordered table
  function gridTable(rows, headerRow, sheet) {
    const t = h('table', { class: 'grid' });
    const tbody = h('tbody');
    t.append(tbody);
    const cols = Math.max(1, ...rows.map((r) => r.length));
    rows.forEach((row, r) => {
      const tr = h('tr');
      for (let c = 0; c < cols; c++) {
        if (sheet?.covered.has(r + ':' + c)) continue;
        const cell = row[c];
        const td = h(headerRow && r === 0 ? 'th' : 'td');
        td.textContent = cell == null ? '' : typeof cell === 'string' ? cell : cell.text;
        if (cell?.num) td.className = 'num';
        const span = sheet?.merges.get(r + ':' + c);
        if (span) { if (span.rows > 1) td.rowSpan = span.rows; if (span.cols > 1) td.colSpan = span.cols; }
        tr.append(td);
      }
      tbody.append(tr);
    });
    return t;
  }

  return {
    open, close, find, zoom, getSaveData, markSaved, exportPdf,
    get isOpen() { return D.open; },
    get dirty() { return D.dirty; },
    get editable() { return D.editable; },
    get name() { return D.name; },
    get zoomLevel() { return D.zoom; },
    get resumed() { return !!D.resumed; },
    undo() { if (D.cm) D.cmApi.undo(D.cm); },
    redo() { if (D.cm) D.cmApi.redo(D.cm); },
    get hasEditor() { return !!D.cm; },
  };
}

// ---------------------------------------------------------------- Markdown helpers
// a "---" block of settings at the very top (front matter) isn't part of the text
function stripFrontMatter(text) {
  const m = /^---[ \t]*\r?\n[\s\S]*?\r?\n(---|\.\.\.)[ \t]*(\r?\n|$)/.exec(text);
  return m ? text.slice(m[0].length) : text;
}
// GitHub's heading ids: lower case, punctuation removed, each space becomes "-" (letters of any language kept)
function slugify(text) {
  return text.trim().toLowerCase().replace(/[^\p{L}\p{N}\p{M}\s_-]/gu, '').replace(/\s/g, '-');
}
// #, ## and ### headings (and the underlined === / --- style) in Markdown source, skipping code blocks
function markdownHeadings(doc) {
  const out = [];
  let fence = null;
  const plain = (t) => t.replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[*_`~]/g, '').trim();
  let i = 1;
  if (doc.lines > 1 && doc.line(1).text.trim() === '---') { // skip YAML front matter
    for (let k = 2; k <= doc.lines; k++) if (/^(---|\.\.\.)\s*$/.test(doc.line(k).text)) { i = k + 1; break; }
  }
  for (; i <= doc.lines; i++) {
    const line = doc.line(i).text;
    const f = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (f) {
      if (!fence) fence = f[1][0];
      else if (f[1][0] === fence) fence = null;
      continue;
    }
    if (fence) continue;
    const atx = /^ {0,3}(#{1,3})[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*$/.exec(line);
    if (atx) { out.push({ label: plain(atx[2]), level: atx[1].length, line: i }); continue; }
    const setext = /^ {0,3}(=+|-+)[ \t]*$/.exec(line);
    if (setext && i > 1) {
      const prev = doc.line(i - 1).text;
      if (prev.trim() && !/^ {0,3}([-*+]|\d+[.)]|#|>)/.test(prev) && !(out.length && out[out.length - 1].line === i - 1)) {
        out.push({ label: plain(prev), level: setext[1][0] === '=' ? 1 : 2, line: i - 1 });
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------- CSV helpers
function detectDelimiter(text) {
  const sample = text.slice(0, 20000).split(/\r?\n/).slice(0, 20).filter(Boolean);
  let best = ',', bestScore = 0;
  for (const d of [',', ';', '\t', '|']) {
    const counts = sample.map((l) => parseCsv(l, d)[0]?.length || 0);
    if (!counts.length) continue;
    const first = counts[0];
    const consistent = counts.filter((c) => c === first).length / counts.length;
    const score = first > 1 ? first * consistent : 0;
    if (score > bestScore) { best = d; bestScore = score; }
  }
  return best;
}
function parseCsv(text, d) {
  const rows = [];
  let row = [], field = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else q = false; }
      else field += ch;
    } else if (ch === '"' && field === '') q = true;
    else if (ch === d) { row.push(field); field = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field); rows.push(row); row = []; field = '';
    } else field += ch;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows;
}
function serializeCsv(rows, d, nl) {
  const needs = new RegExp(`["\\r\\n${d === '\t' ? '\\t' : d.replace(/[|]/g, '\\|')}]`);
  return rows.map((r) => r.map((f) => (needs.test(f) ? '"' + f.replace(/"/g, '""') + '"' : f)).join(d)).join(nl) + nl;
}
function colName(c) {
  let s = '';
  for (c++; c > 0; c = Math.floor((c - 1) / 26)) s = String.fromCharCode(65 + ((c - 1) % 26)) + s;
  return s;
}

// ---------------------------------------------------------------- OOXML helpers
const parseXml = (s) => new DOMParser().parseFromString(s, 'application/xml');
const all = (node, name) => (node ? [...node.getElementsByTagNameNS('*', name)] : []);
const first = (node, name) => (node ? node.getElementsByTagNameNS('*', name)[0] || null : null);
const kids = (node, name) => (node ? [...node.children].filter((c) => c.localName === name) : []);
const kid = (node, name) => kids(node, name)[0] || null;
const R_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const rAttr = (el, name) => el?.getAttributeNS(R_NS, name) || el?.getAttribute('r:' + name) || null;
async function zipText(zip, path) { const f = zip.file(path); return f ? f.async('string') : null; }
function resolvePath(base, target) {
  if (target.startsWith('/')) return target.slice(1);
  const parts = base.split('/'); parts.pop();
  for (const seg of target.split('/')) { if (seg === '..') parts.pop(); else if (seg !== '.') parts.push(seg); }
  return parts.join('/');
}
async function readRels(zip, partPath) {
  const dir = partPath.split('/'); const file = dir.pop();
  const xml = await zipText(zip, [...dir, '_rels', file + '.rels'].join('/'));
  const map = new Map();
  if (!xml) return map;
  for (const r of all(parseXml(xml), 'Relationship')) {
    map.set(r.getAttribute('Id'), { target: r.getAttribute('TargetMode') === 'External' ? r.getAttribute('Target') : resolvePath(partPath, r.getAttribute('Target')), type: r.getAttribute('Type') || '', external: r.getAttribute('TargetMode') === 'External' });
  }
  return map;
}

// ---- xlsx
async function readWorkbook(zip) {
  const wbPath = 'xl/workbook.xml';
  const wb = parseXml(await zipText(zip, wbPath));
  const rels = await readRels(zip, wbPath);
  const date1904 = first(wb, 'workbookPr')?.getAttribute('date1904') === '1' || first(wb, 'workbookPr')?.getAttribute('date1904') === 'true';
  const sheets = all(wb, 'sheet').map((s) => ({ name: s.getAttribute('name'), path: rels.get(rAttr(s, 'id'))?.target, hidden: s.getAttribute('state') === 'hidden' || s.getAttribute('state') === 'veryHidden' }))
    .filter((s) => s.path && !s.hidden);
  const strings = [];
  const ssXml = await zipText(zip, 'xl/sharedStrings.xml');
  if (ssXml) for (const si of kids(parseXml(ssXml).documentElement, 'si')) strings.push(all(si, 't').filter((t) => t.parentElement.localName !== 'rPh').map((t) => t.textContent).join(''));
  const fmts = new Map(); const xfs = [];
  const stXml = await zipText(zip, 'xl/styles.xml');
  if (stXml) {
    const st = parseXml(stXml);
    for (const f of all(st, 'numFmt')) fmts.set(+f.getAttribute('numFmtId'), f.getAttribute('formatCode'));
    for (const xf of kids(first(st, 'cellXfs'), 'xf')) xfs.push(+xf.getAttribute('numFmtId') || 0);
  }
  return { sheets, strings, fmts, xfs, date1904 };
}
function fmtKind(wb, styleIdx) {
  const id = wb.xfs[styleIdx] ?? 0;
  if ((id >= 14 && id <= 22) || (id >= 45 && id <= 47)) return id >= 18 && id <= 21 || id >= 45 ? 'time' : id === 22 ? 'datetime' : 'date';
  if (id === 9 || id === 10) return 'percent';
  const code = wb.fmts.get(id);
  if (!code) return 'general';
  const bare = code.replace(/"[^"]*"|\[[^\]]*\]|\\./g, '');
  if (/%/.test(bare)) return 'percent';
  const hasDate = /[dy]/i.test(bare) || /m{3,}/i.test(bare), hasTime = /[hs]/i.test(bare);
  if (hasDate && hasTime) return 'datetime';
  if (hasDate || /(^|[^h:])m+([^:s]|$)/i.test(bare) && !/[#0]/.test(bare)) return 'date';
  if (hasTime) return 'time';
  return 'general';
}
function formatCell(wb, raw, styleIdx) {
  const n = Number(raw);
  const kind = fmtKind(wb, styleIdx);
  if (kind === 'percent') return trimNum(n * 100) + '%';
  if (kind === 'date' || kind === 'datetime' || kind === 'time') {
    const ms = Math.round((n + (wb.date1904 ? 1462 : 0) - 25569) * 86400000);
    const d = new Date(ms);
    if (isNaN(d)) return String(raw);
    const p = (x) => String(x).padStart(2, '0');
    const date = `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}`;
    const time = `${p(d.getUTCHours())}:${p(d.getUTCMinutes())}${d.getUTCSeconds() ? ':' + p(d.getUTCSeconds()) : ''}`;
    return kind === 'date' ? date : kind === 'time' ? time : date + ' ' + time;
  }
  return trimNum(n);
}
const trimNum = (n) => (Number.isFinite(n) ? String(parseFloat(n.toPrecision(12))) : String(n));
function cellRef(ref) {
  const m = /^([A-Z]+)(\d+)$/.exec(ref || '');
  if (!m) return null;
  let c = 0;
  for (const ch of m[1]) c = c * 26 + (ch.charCodeAt(0) - 64);
  return [+m[2] - 1, c - 1];
}
async function readSheet(zip, wb, sheet) {
  const doc = parseXml(await zipText(zip, sheet.path) || '<worksheet/>');
  const cells = new Map();
  let maxRow = -1, maxCol = -1;
  let rowIdx = -1;
  for (const row of all(doc, 'row')) {
    rowIdx = row.hasAttribute('r') ? +row.getAttribute('r') - 1 : rowIdx + 1;
    let colIdx = -1;
    for (const c of kids(row, 'c')) {
      const pos = cellRef(c.getAttribute('r'));
      colIdx = pos ? pos[1] : colIdx + 1;
      const t = c.getAttribute('t');
      const v = kid(c, 'v')?.textContent;
      const f = kid(c, 'f')?.textContent;
      let text = '', num = false;
      if (t === 's') text = wb.strings[+v] ?? '';
      else if (t === 'inlineStr') text = all(kid(c, 'is'), 't').map((x) => x.textContent).join('');
      else if (t === 'str' || t === 'e') text = v ?? '';
      else if (t === 'b') text = v === '1' ? 'TRUE' : 'FALSE';
      else if (v != null && v !== '') { text = formatCell(wb, v, +(c.getAttribute('s') || 0)); num = true; }
      if (text === '' && !f) continue;
      cells.set(rowIdx + ':' + colIdx, { text, num, formula: f || null });
      if (rowIdx > maxRow) maxRow = rowIdx;
      if (colIdx > maxCol) maxCol = colIdx;
    }
  }
  const merges = new Map(), covered = new Set();
  for (const m of all(doc, 'mergeCell')) {
    const [a, b] = (m.getAttribute('ref') || '').split(':').map(cellRef);
    if (!a || !b) continue;
    merges.set(a[0] + ':' + a[1], { rows: b[0] - a[0] + 1, cols: b[1] - a[1] + 1 });
    for (let r = a[0]; r <= b[0]; r++) for (let c = a[1]; c <= b[1]; c++) if (r !== a[0] || c !== a[1]) covered.add(r + ':' + c);
    maxRow = Math.max(maxRow, b[0]); maxCol = Math.max(maxCol, b[1]);
  }
  return { cells, maxRow, maxCol, merges, covered };
}

// ---- pptx
async function readPresentation(zip) {
  const pPath = 'ppt/presentation.xml';
  const pres = parseXml(await zipText(zip, pPath));
  const rels = await readRels(zip, pPath);
  const sz = first(pres, 'sldSz');
  const cx = +(sz?.getAttribute('cx') || 12192000), cy = +(sz?.getAttribute('cy') || 6858000);
  const slides = all(pres, 'sldId').map((s) => rels.get(rAttr(s, 'id'))?.target).filter(Boolean);
  // theme colours for schemeClr references
  const theme = {};
  const themeRel = [...rels.values()].find((r) => r.type.endsWith('/theme'));
  const masterRel = [...rels.values()].find((r) => r.type.endsWith('/slideMaster'));
  let themePath = themeRel?.target;
  if (!themePath && masterRel) themePath = [...(await readRels(zip, masterRel.target)).values()].find((r) => r.type.endsWith('/theme'))?.target;
  const themeXml = themePath && (await zipText(zip, themePath));
  if (themeXml) {
    const scheme = first(parseXml(themeXml), 'clrScheme');
    for (const c of scheme ? [...scheme.children] : []) {
      const v = first(c, 'srgbClr')?.getAttribute('val') || first(c, 'sysClr')?.getAttribute('lastClr');
      if (v) theme[c.localName] = '#' + v;
    }
  }
  Object.assign(theme, { tx1: theme.dk1, bg1: theme.lt1, tx2: theme.dk2, bg2: theme.lt2 });
  return { cx, cy, slides, theme, cache: new Map() };
}
function colorOf(fillParent, theme) {
  if (!fillParent) return null;
  const solid = kid(fillParent, 'solidFill') || (fillParent.localName === 'solidFill' ? fillParent : null);
  if (!solid) return null;
  const c = solid.firstElementChild;
  if (!c) return null;
  let hex = c.localName === 'srgbClr' ? '#' + c.getAttribute('val') : c.localName === 'schemeClr' ? theme[c.getAttribute('val')] : c.localName === 'sysClr' ? '#' + (c.getAttribute('lastClr') || '000000') : null;
  if (!hex) return null;
  const alpha = kid(c, 'alpha');
  if (alpha) {
    const a = +alpha.getAttribute('val') / 100000;
    const n = parseInt(hex.slice(1), 16);
    return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`;
  }
  return hex;
}
async function layoutInfo(zip, deck, path) {
  if (deck.cache.has(path)) return deck.cache.get(path);
  const xml = await zipText(zip, path);
  const doc = xml ? parseXml(xml) : null;
  const rels = await readRels(zip, path);
  const ph = [];
  for (const sp of all(doc, 'sp')) {
    const p = first(sp, 'ph');
    const off = first(kid(sp, 'spPr'), 'off'), ext = first(kid(sp, 'spPr'), 'ext');
    if (p && off && ext) ph.push({ type: p.getAttribute('type') || 'body', idx: p.getAttribute('idx'), x: +off.getAttribute('x'), y: +off.getAttribute('y'), w: +ext.getAttribute('cx'), h: +ext.getAttribute('cy') });
  }
  const bgPr = first(first(doc, 'bg'), 'bgPr');
  const info = { ph, bg: colorOf(bgPr, deck.theme), rels, txStyles: null };
  const tx = first(doc, 'txStyles');
  if (tx) {
    const sizes = (style) => Array.from({ length: 9 }, (_, i) => {
      const sz = first(kid(style, 'lvl' + (i + 1) + 'pPr'), 'defRPr')?.getAttribute('sz');
      return sz ? +sz / 100 : null;
    });
    info.txStyles = { title: sizes(kid(tx, 'titleStyle'))[0], body: sizes(kid(tx, 'bodyStyle')), other: sizes(kid(tx, 'otherStyle')) };
  }
  deck.cache.set(path, info);
  return info;
}
async function readSlide(zip, deck, path, urls) {
  const doc = parseXml(await zipText(zip, path));
  const rels = await readRels(zip, path);
  const layoutPath = [...rels.values()].find((r) => r.type.endsWith('/slideLayout'))?.target;
  const layout = layoutPath ? await layoutInfo(zip, deck, layoutPath) : { ph: [], rels: new Map() };
  const masterPath = [...layout.rels.values()].find((r) => r.type.endsWith('/slideMaster'))?.target;
  const master = masterPath ? await layoutInfo(zip, deck, masterPath) : { ph: [] };
  const findPh = (p) => {
    const type = p.getAttribute('type') || 'body', idx = p.getAttribute('idx');
    const pick = (list) => (idx != null && list.find((x) => x.idx === idx)) || list.find((x) => x.type === type) ||
      (type === 'ctrTitle' && list.find((x) => x.type === 'title')) || (type === 'subTitle' && list.find((x) => x.type === 'body'));
    return pick(layout.ph) || pick(master.ph);
  };
  const shapes = [];
  const box = (x, y, w, hgt) => `left:${(x / deck.cx) * 100}%;top:${(y / deck.cy) * 100}%;width:${(w / deck.cx) * 100}%;height:${(hgt / deck.cy) * 100}%`;
  const media = async (rid) => {
    const rel = rels.get(rid);
    if (!rel || rel.external) return null;
    const f = zip.file(rel.target);
    if (!f) return null;
    const ext = extOf(rel.target);
    const type = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', svg: 'image/svg+xml', webp: 'image/webp', bmp: 'image/bmp' }[ext];
    if (!type) return null;
    const url = URL.createObjectURL(new Blob([await f.async('uint8array')], { type }));
    urls.push(url);
    return url;
  };
  const xfrmOf = (node, ph) => {
    const x = first(kid(node, 'spPr') || kid(node, 'grpSpPr') || node, 'xfrm');
    const off = kid(x, 'off'), ext = kid(x, 'ext');
    if (off && ext) return { x: +off.getAttribute('x'), y: +off.getAttribute('y'), w: +ext.getAttribute('cx'), h: +ext.getAttribute('cy'), rot: +(x.getAttribute('rot') || 0) / 60000 };
    return ph ? { ...ph, rot: 0 } : null;
  };
  const walk = async (tree, map) => {
    for (const node of tree.children) {
      const name = node.localName;
      if (name === 'grpSp') {
        const gx = first(kid(node, 'grpSpPr'), 'xfrm');
        const off = kid(gx, 'off'), ext = kid(gx, 'ext'), choff = kid(gx, 'chOff'), chext = kid(gx, 'chExt');
        let sub = map;
        if (off && ext && choff && chext) {
          const sx = (+ext.getAttribute('cx') || 1) / (+chext.getAttribute('cx') || 1), sy = (+ext.getAttribute('cy') || 1) / (+chext.getAttribute('cy') || 1);
          const ox = +off.getAttribute('x'), oy = +off.getAttribute('y'), cxo = +choff.getAttribute('x'), cyo = +choff.getAttribute('y');
          sub = (r) => map({ x: ox + (r.x - cxo) * sx, y: oy + (r.y - cyo) * sy, w: r.w * sx, h: r.h * sy, rot: r.rot });
        }
        await walk(node, sub);
        continue;
      }
      if (name !== 'sp' && name !== 'pic' && name !== 'graphicFrame') continue;
      const ph = first(node, 'ph');
      const phPos = ph ? findPh(ph) : null;
      let r = xfrmOf(node, phPos);
      if (name === 'graphicFrame') {
        const gx = kid(node, 'xfrm');
        const off = kid(gx, 'off'), ext = kid(gx, 'ext');
        r = off && ext ? { x: +off.getAttribute('x'), y: +off.getAttribute('y'), w: +ext.getAttribute('cx'), h: +ext.getAttribute('cy'), rot: 0 } : phPos;
      }
      if (!r) continue;
      r = map(r);
      const el = h('div', { class: 'shape', style: box(r.x, r.y, r.w, r.h) + (r.rot ? `;transform:rotate(${r.rot}deg)` : '') });
      if (name === 'pic') {
        const url = await media(rAttr(first(node, 'blip'), 'embed'));
        if (url) el.append(h('img', { src: url, alt: '' }));
        else el.classList.add('missing');
      } else if (name === 'graphicFrame') {
        const tbl = first(node, 'tbl');
        if (tbl) {
          const t = h('table', { class: 'pptx-table' });
          for (const tr of kids(tbl, 'tr')) {
            const row = h('tr');
            for (const tc of kids(tr, 'tc')) {
              if (tc.getAttribute('hMerge') === '1' || tc.getAttribute('vMerge') === '1') continue;
              const td = h('td');
              if (tc.getAttribute('gridSpan')) td.colSpan = +tc.getAttribute('gridSpan');
              if (tc.getAttribute('rowSpan')) td.rowSpan = +tc.getAttribute('rowSpan');
              const fill = colorOf(kid(tc, 'tcPr'), deck.theme);
              if (fill) td.style.background = fill;
              appendText(td, first(tc, 'txBody'), deck, 'other', false, master.txStyles);
              row.append(td);
            }
            t.append(row);
          }
          el.append(t);
        } else if (first(node, 'chart')) el.append(h('div', { class: 'placeholder', text: '[chart]' }));
        else continue;
      } else {
        const spPr = kid(node, 'spPr');
        const fill = colorOf(spPr, deck.theme);
        if (fill) el.style.background = fill;
        const ln = kid(spPr, 'ln');
        const line = colorOf(ln, deck.theme);
        if (line && !kid(ln, 'noFill')) el.style.border = `max(1px, calc(${(+(ln.getAttribute('w') || 12700)) / 12700} * 100cqw / var(--sw))) solid ${line}`;
        if (first(spPr, 'prstGeom')?.getAttribute('prst') === 'ellipse') el.style.borderRadius = '50%';
        const blip = first(kid(node, 'blipFill') || spPr, 'blip');
        if (blip) { const url = await media(rAttr(blip, 'embed')); if (url) { el.style.backgroundImage = `url("${url}")`; el.style.backgroundSize = 'cover'; } }
        const tx = kid(node, 'txBody');
        if (tx) {
          const anchor = first(tx, 'bodyPr')?.getAttribute('anchor');
          el.classList.add('text', 'anchor-' + (anchor || (ph && /title/i.test(ph.getAttribute('type') || '') ? 'ctr' : 't')));
          appendText(el, tx, deck, ph ? (ph.getAttribute('type') || 'body') : 'other', !!ph && !/title/i.test(ph.getAttribute('type') || '') && (ph.getAttribute('type') || 'body') === 'body', master.txStyles);
        }
        if (!fill && !tx && !blip && !line) continue;
      }
      shapes.push(el);
    }
  };
  await walk(first(doc, 'spTree') || doc.documentElement, (r) => r);
  const bg = colorOf(first(first(doc, 'bg'), 'bgPr'), deck.theme) || layout.bg || master.bg || '#fff';
  return { shapes, bg };
}
function appendText(el, txBody, deck, phType, bullets, styles) {
  if (!txBody) return;
  const isTitle = /title/i.test(phType) && phType !== 'subTitle';
  const defaultSize = (lvl) => {
    if (isTitle) return styles?.title || (phType === 'ctrTitle' ? 44 : 36);
    if (phType === 'other') return styles?.other?.[lvl] || 18;
    return styles?.body?.[lvl] || (phType === 'subTitle' ? 24 : 22);
  };
  const inner = h('div', { class: 'tx' });
  for (const p of kids(txBody, 'p')) {
    const pPr = kid(p, 'pPr');
    const para = h('p');
    const algn = pPr?.getAttribute('algn');
    if (algn) para.style.textAlign = { ctr: 'center', r: 'right', just: 'justify' }[algn] || 'left';
    const lvl = +(pPr?.getAttribute('lvl') || 0);
    if (lvl) para.style.paddingLeft = lvl * 1.5 + 'em';
    const buChar = first(pPr, 'buChar')?.getAttribute('char');
    const hasBullet = !kid(pPr, 'buNone') && (buChar || first(pPr, 'buAutoNum') || bullets);
    let size = null;
    for (const r of [...p.children]) {
      if (r.localName === 'br') { para.append(h('br')); continue; }
      if (r.localName !== 'r' && r.localName !== 'fld') continue;
      const rPr = kid(r, 'rPr');
      const span = h('span', { text: kid(r, 't')?.textContent || '' });
      const sz = rPr?.getAttribute('sz');
      if (sz) { size = +sz / 100; span.style.fontSize = `calc(${size} * 100cqw / var(--sw))`; }
      if (rPr?.getAttribute('b') === '1') span.style.fontWeight = '700';
      if (rPr?.getAttribute('i') === '1') span.style.fontStyle = 'italic';
      if (rPr?.getAttribute('u') && rPr.getAttribute('u') !== 'none') span.style.textDecoration = 'underline';
      const color = colorOf(rPr, deck.theme);
      if (color) span.style.color = color;
      para.append(span);
    }
    const endSz = first(p, 'endParaRPr')?.getAttribute('sz');
    para.style.fontSize = `calc(${size || (endSz ? +endSz / 100 : defaultSize(lvl))} * 100cqw / var(--sw))`;
    if (!para.textContent.trim() && !para.querySelector('br')) para.append(' ');
    else if (hasBullet) para.prepend(h('span', { class: 'bullet', text: (buChar || '•') + ' ' }));
    inner.append(para);
  }
  el.append(inner);
}
