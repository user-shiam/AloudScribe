// Turns an uploaded file into something to show ({ root }) and, for PDFs, a list of
// text blocks and tables worked out from the page layout ({ items }).
import DOMPurify from './lib/dompurify/dist/purify.es.mjs';
import { marked } from './lib/marked/lib/marked.esm.js';
import { Text } from './segments.js';

export const PAGE_WIDTH = 820;
const MAX_ROWS = 5000;
const el = (tag, text, cls) => {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (cls) node.className = cls;
  return node;
};

const scripts = new Map();
function loadScript(src) {
  if (!scripts.has(src)) {
    scripts.set(src, new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src;
      s.onload = resolve;
      s.onerror = () => { scripts.delete(src); reject(new Error('A part of the app failed to load. Is the server still running?')); };
      document.head.append(s);
    }));
  }
  return scripts.get(src);
}

export async function loadFile(file) {
  const ext = (file.name.match(/\.([^.]+)$/)?.[1] || '').toLowerCase();
  const buffer = await file.arrayBuffer();
  switch (ext) {
    case 'pdf': return loadPdf(buffer);
    case 'docx': case 'docm': return loadDocx(buffer);
    case 'doc': return loadDoc(buffer);
    case 'pptx': return loadPptx(buffer);
    case 'xlsx': case 'xlsm': case 'xls': case 'ods': return loadSheet(buffer);
    case 'csv': case 'tsv': return loadSheet(decode(buffer), ext === 'tsv' ? '\t' : undefined);
    case 'md': case 'markdown': case 'mdx': return loadMarkdown(decode(buffer));
    case 'html': case 'htm': return { root: fromHtml(decode(buffer)) };
    case 'rtf': case 'odt': case 'epub': case 'ppt': case 'pages':
      throw new Error(`.${ext} files are not supported. Save it as .docx or .pdf and open that.`);
    default: return loadText(decode(buffer), ext);
  }
}

export const loadMarkdownText = (text) => loadMarkdown(text);

function decode(buffer) {
  const b = new Uint8Array(buffer);
  let text;
  if (b[0] === 0xff && b[1] === 0xfe) text = new TextDecoder('utf-16le').decode(b);
  else if (b[0] === 0xfe && b[1] === 0xff) text = new TextDecoder('utf-16be').decode(b);
  else {
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(b); }
    catch { text = new TextDecoder('windows-1252').decode(b); }
  }
  if (text.slice(0, 5000).includes('\0')) throw new Error('This does not look like a document with text in it.');
  return text.replace(/\r\n?/g, '\n');
}

function fromHtml(html) {
  const clean = DOMPurify.sanitize(html, {
    SANITIZE_NAMED_PROPS: true,
    FORBID_TAGS: ['style', 'form', 'button', 'select', 'textarea', 'video', 'audio', 'svg', 'math'],
    FORBID_ATTR: ['style', 'width', 'height', 'bgcolor', 'color'],
  });
  const root = el('article', null, 'doc');
  // Parsed in a detached document so nothing outside the file is requested.
  const { body } = new DOMParser().parseFromString(clean, 'text/html');
  // Pictures that live outside the file cannot be shown, so show their description.
  for (const img of body.querySelectorAll('img')) {
    if (!/^data:/i.test(img.getAttribute('src') || '')) {
      const alt = img.getAttribute('alt');
      if (alt) { const s = el('span', null, 'img-missing'); s.append('Image: ' + alt); img.replaceWith(s); } else img.remove();
    }
  }
  root.append(...body.childNodes);
  for (const code of root.querySelectorAll('pre > code[class*="language-"]')) {
    code.parentElement.dataset.lang = code.className.match(/language-(\S+)/)[1].toLowerCase();
  }
  for (const node of root.querySelectorAll('[class]')) node.removeAttribute('class');
  for (const a of root.querySelectorAll('a')) {
    if (/^(https?|mailto):/i.test(a.getAttribute('href') || '')) { a.target = '_blank'; a.rel = 'noopener noreferrer'; }
    else a.removeAttribute('href');
  }
  for (const input of root.querySelectorAll('input')) {
    if (input.type === 'checkbox') input.disabled = true; else input.remove();
  }
  for (const table of root.querySelectorAll('table')) {
    if (table.parentElement.closest('table')) continue;
    const wrap = el('div', null, 'table-wrap');
    table.replaceWith(wrap);
    wrap.append(table);
  }
  return root;
}

function loadMarkdown(text) {
  const front = text.match(/^\uFEFF?---\n([\s\S]*?)\n---(?:\n|$)/);
  const root = fromHtml(marked.parse(front ? text.slice(front[0].length) : text.replace(/^\uFEFF/, ''), { gfm: true }));
  if (front) {
    const pre = el('pre', front[1]);
    pre.dataset.silent = '';
    root.prepend(pre);
  }
  return { root };
}

async function loadDocx(buffer) {
  await loadScript('lib/mammoth/mammoth.browser.min.js');
  const { value } = await window.mammoth.convertToHtml({ arrayBuffer: buffer });
  return { root: fromHtml(value) };
}

async function loadDoc(buffer) {
  if ('hosted' in document.documentElement.dataset) throw new Error('Old .doc files open only in the Windows version. Save it as .docx and try again.');
  const res = await fetch('/api/doc', { method: 'POST', body: buffer });
  const text = await res.text();
  if (!res.ok) throw new Error(text);
  return loadText(text.replace(/\r\n?/g, '\n'), 'doc');
}

function buildTable(rows, { header = false } = {}) {
  const table = el('table');
  rows.forEach((row, r) => {
    const tr = el('tr');
    for (const value of row) tr.append(el(header && r === 0 ? 'th' : 'td', value));
    table.append(tr);
  });
  const wrap = el('div', null, 'table-wrap');
  wrap.append(table);
  return wrap;
}

const CODE = /^(json|xml|ya?ml|toml|ini|js|mjs|ts|tsx|jsx|css|py|cs|java|c|cpp|h|go|rs|sh|ps1|sql|php|rb|swift|kt)$/;

function loadText(text, ext) {
  const root = el('article', null, 'doc');
  const lines = text.replace(/^\uFEFF/, '').split('\n');
  if (CODE.test(ext)) {
    // The file is the code, so it is read in full whatever the code setting says.
    const pre = el('pre', lines.join('\n'));
    pre.dataset.read = '';
    root.append(pre);
    return { root };
  }
  let para = '';
  const flush = () => { if (para.trim()) root.append(el('p', para)); para = ''; };
  for (let i = 0; i < lines.length; i++) {
    const cells = lines[i].split('\t').length;
    let j = i;
    while (cells > 1 && j < lines.length && lines[j].split('\t').length === cells && lines[j].trim()) j++;
    if (j - i >= 2) {
      flush();
      const rows = lines.slice(i, j).map((l) => l.split('\t').map((c) => c.trim()));
      while (rows.every((r) => r.length > 1 && !r.at(-1))) rows.forEach((r) => r.pop());
      root.append(buildTable(rows));
      i = j - 1;
    } else if (!lines[i].trim()) flush();
    else if (!para) para = lines[i];
    else {
      // Rejoin sentences that were hard-wrapped; keep real line breaks.
      const prev = lines[i - 1] || '';
      const wrapped = prev.length > 50 && !/[.!?:;]\s*$/.test(prev) && !/^\s*([-*•]|\d+[.)])\s/.test(lines[i]);
      if (!wrapped) flush();
      para += (para ? ' ' : '') + (para ? lines[i].trim() : lines[i]);
    }
  }
  flush();
  return { root };
}

async function loadSheet(data, separator) {
  await loadScript('lib/xlsx/dist/xlsx.full.min.js');
  const X = window.XLSX;
  const isText = typeof data === 'string';
  const book = isText ? X.read(data, { type: 'string', raw: true, FS: separator }) : X.read(data, { type: 'array', dateNF: 'yyyy-mm-dd' });
  const root = el('article', null, 'doc doc-wide');
  for (const name of book.SheetNames) {
    let rows = X.utils.sheet_to_json(book.Sheets[name], { header: 1, raw: false, defval: '', blankrows: false });
    if (!rows.length) continue;
    const used = rows[0].map((_, c) => rows.some((r) => String(r[c] ?? '').trim()));
    rows = rows.map((r) => used.flatMap((keep, c) => (keep ? [String(r[c] ?? '')] : [])));
    if (!isText) root.append(el('h2', name));
    root.append(buildTable(rows.slice(0, MAX_ROWS)));
    if (rows.length > MAX_ROWS) root.append(el('p', `Only the first ${MAX_ROWS} of ${rows.length} rows are shown.`));
  }
  return { root };
}

async function loadPptx(buffer) {
  await loadScript('lib/jszip/dist/jszip.min.js');
  const zip = await window.JSZip.loadAsync(buffer);
  const xml = async (p) => new DOMParser().parseFromString(await zip.file(p).async('string'), 'application/xml');
  const tags = (node, name) => [...node.getElementsByTagName(name)];
  const pres = await xml('ppt/presentation.xml');
  const rels = new Map(tags(await xml('ppt/_rels/presentation.xml.rels'), 'Relationship').map((r) => [r.getAttribute('Id'), r.getAttribute('Target')]));
  const paraText = (p) => tags(p, 'a:t').map((t) => t.textContent).join('');
  const root = el('article', null, 'doc');
  let number = 0;
  for (const id of tags(pres, 'p:sldId')) {
    const target = rels.get(id.getAttribute('r:id'));
    const slide = await xml(target.startsWith('/') ? target.slice(1) : 'ppt/' + target);
    root.append(el('h2', `Slide ${++number}`));
    for (const node of slide.querySelectorAll('*')) {
      if (node.nodeName === 'a:tbl') {
        root.append(buildTable(tags(node, 'a:tr').map((tr) => tags(tr, 'a:tc').map((tc) => tags(tc, 'a:p').map(paraText).join(' ')))));
      } else if (node.nodeName === 'p:txBody') {
        const kind = node.parentNode.getElementsByTagName('p:ph')[0]?.getAttribute('type') || '';
        if (/^(sldNum|dt|ftr)$/.test(kind)) continue;
        for (const p of tags(node, 'a:p')) {
          const text = paraText(p);
          if (text.trim()) root.append(el(/title/i.test(kind) ? 'h3' : 'p', text));
        }
      }
    }
  }
  return { root };
}

// ---------- PDF ----------

const measure = document.createElement('canvas').getContext('2d');

async function loadPdf(buffer) {
  const base = new URL('./lib/pdfjs-dist/', import.meta.url).href;
  const pdfjs = await import('./lib/pdfjs-dist/legacy/build/pdf.min.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc = base + 'legacy/build/pdf.worker.min.mjs';
  let pdf;
  try {
    pdf = await pdfjs.getDocument({
      data: buffer, isEvalSupported: false, cMapUrl: base + 'cmaps/', cMapPacked: true,
      standardFontDataUrl: base + 'standard_fonts/', wasmUrl: base + 'wasm/', iccUrl: base + 'iccs/',
    }).promise;
  } catch (e) {
    throw new Error(e?.name === 'PasswordException' ? 'This PDF is password protected. Save a copy without the password first.' : 'This PDF could not be opened. It may be damaged.');
  }
  const root = el('div', null, 'pdf');
  const lines = [];
  const rendered = new IntersectionObserver((entries) => {
    for (const { isIntersecting, target } of entries) {
      if (!isIntersecting) continue;
      rendered.unobserve(target);
      renderPage(pdf, target).catch((e) => console.error('Page failed to draw', e));
    }
  }, { rootMargin: '1200px 0px' });

  for (let n = 1; n <= pdf.numPages; n++) {
    const page = await pdf.getPage(n);
    const viewport = page.getViewport({ scale: PAGE_WIDTH / page.getViewport({ scale: 1 }).width });
    const div = el('div', null, 'pdf-page');
    div.dataset.page = n;
    div.style.width = `${viewport.width}px`;
    div.style.height = `${viewport.height}px`;
    root.append(div);
    const layer = el('div', null, 'pdf-text');
    div.append(layer);
    const { items } = await page.getTextContent();
    lines.push(...pageLines(items, viewport, layer, pdfjs, n));
    rendered.observe(div);
  }
  const items = layoutItems(lines);
  if (!items.length) throw new Error('This PDF has no readable text. It is probably a scan, which would need text recognition first.');
  return { root, items, dispose: () => { rendered.disconnect(); pdf.loadingTask.destroy(); } };
}

async function renderPage(pdf, div) {
  const page = await pdf.getPage(Number(div.dataset.page));
  const ratio = Math.min(window.devicePixelRatio || 1, 2) * (PAGE_WIDTH / page.getViewport({ scale: 1 }).width);
  const viewport = page.getViewport({ scale: ratio });
  const canvas = el('canvas');
  canvas.width = Math.floor(viewport.width);
  canvas.height = Math.floor(viewport.height);
  await page.render({ canvas, viewport }).promise;
  div.prepend(canvas);
}

function pageLines(items, viewport, layer, pdfjs, page) {
  const lines = [];
  let line = null;
  for (const item of items) {
    if (!item.str?.trim()) continue;
    const t = pdfjs.Util.transform(viewport.transform, item.transform);
    const size = Math.hypot(t[2], t[3]);
    if (Math.abs(t[1]) > size * 0.1) continue; // rotated text, usually a watermark or side label
    const x = t[4], y = t[5], width = item.width * viewport.scale;
    const span = el('span', item.str);
    measure.font = `${size}px sans-serif`;
    const natural = measure.measureText(item.str).width || 1;
    span.style.cssText = `left:${x}px;top:${y - size * 0.88}px;font-size:${size}px;transform:scaleX(${width / natural})`;
    layer.append(span);

    const piece = { node: span.firstChild, str: item.str, x0: x, x1: x + width };
    const same = line && Math.abs(y - line.y) < size * 0.5 && x >= line.x1 - size;
    if (!same) {
      line = { page, y, size, x0: x, x1: x, cells: [], height: viewport.height };
      lines.push(line);
    }
    const last = line.cells.at(-1);
    if (last && x - last.x1 < size * 1.2) { last.pieces.push(piece); last.x1 = piece.x1; }
    else line.cells.push({ x0: x, x1: piece.x1, pieces: [piece], size });
    line.x1 = piece.x1;
  }
  for (const l of lines) {
    // A bullet or number followed by a gap is a list item, not a table row.
    if (l.cells.length > 1 && /^([•▪◦‣·–-]|\(?\w{1,3}[.)]|\d+(\.\d+)+)$/.test(cellText(l.cells[0]).trim())) {
      const [a, b] = l.cells.splice(0, 2);
      l.cells.unshift({ ...a, x1: b.x1, pieces: [...a.pieces, ...b.pieces] });
      l.bullet = true;
    }
  }
  return lines.filter((l) => {
    const margin = l.y < l.height * 0.08 || l.y > l.height * 0.92;
    return !(margin && /^(page\s*)?\W*\d+\W*(\s*(of|\/)\s*\d+)?$/i.test(l.cells.map(cellText).join(' ').trim()));
  });
}

const cellText = (cell) => cell.pieces.map((p) => p.str).join(' ');

function addCell(text, cell) {
  let prev = null;
  for (const p of cell.pieces) {
    if (prev && p.x0 - prev.x1 > cell.size * 0.15) text.space();
    text.add(p.node);
    prev = p;
  }
}

function tableAt(lines, start) {
  if (lines[start].cells.length < 2) return null;
  const cols = lines[start].cells.map((c) => ({ x0: c.x0, x1: c.x1 }));
  const rows = [];
  let i = start;
  for (; i < lines.length; i++) {
    const line = lines[i], prev = lines[i - 1];
    if (i > start && (line.page !== prev.page || line.y <= prev.y || line.y - prev.y > line.size * 4)) break;
    const placed = [];
    for (const cell of line.cells) {
      let best = -1, score = 0;
      cols.forEach((c, k) => {
        const overlap = Math.min(c.x1, cell.x1) - Math.max(c.x0, cell.x0);
        if (overlap > score) { best = k; score = overlap; }
      });
      if (best < 0 || placed[best]) { placed.length = 0; break; }
      placed[best] = [cell];
    }
    const count = placed.filter(Boolean).length;
    // A line holding only later columns, set tight under the row above, is wrapped cell text.
    const wraps = i > start && count && !placed[0] && line.y - prev.y < line.size * 1.6;
    if (!count || (count < 2 && !wraps)) break;
    placed.forEach((cells, k) => {
      if (!cells) return;
      cols[k].x0 = Math.min(cols[k].x0, cells[0].x0);
      cols[k].x1 = Math.max(cols[k].x1, cells[0].x1);
      if (wraps) (rows.at(-1)[k] ||= []).push(cells[0]);
    });
    if (!wraps) rows.push(placed);
  }
  if (rows.length < (cols.length > 2 ? 2 : 3)) return null;
  return { cols, rows, next: i };
}

function layoutItems(lines) {
  const items = [];
  let text = null, prev = null;
  const toText = (cells) => {
    const t = new Text();
    (cells || []).forEach((c, k) => { if (k) t.space(); addCell(t, c); });
    return t;
  };
  for (let i = 0; i < lines.length; i++) {
    const table = tableAt(lines, i);
    if (table) {
      const flat = table.rows.flatMap((r) => r.filter(Boolean));
      const average = flat.reduce((n, cells) => n + cells.map(cellText).join(' ').length, 0) / flat.length;
      if (table.cols.length === 2 && average > 38) {
        // Two columns of prose sharing baselines: read down the left one, then the right one.
        for (let c = 0; c < 2; c++) {
          const column = new Text();
          for (const row of table.rows) for (const cell of row[c] || []) { if (column.text) joinLine(column); addCell(column, cell); }
          items.push({ type: 'text', text: column });
        }
      } else {
        items.push({ type: 'table', rows: table.rows.map((r) => table.cols.map((_, c) => toText(r[c]))) });
      }
      text = prev = null;
      i = table.next - 1;
      continue;
    }
    const line = lines[i];
    const first = cellText(line.cells[0]).trim();
    const bullet = line.bullet || /^([•▪◦‣]|\d{1,2}[.)]\s)/.test(first);
    const dy = prev ? line.y - prev.y : 0;
    const flows = prev && !bullet && Math.abs(line.size - prev.size) < prev.size * 0.1 && (
      line.page === prev.page && dy > 0 ? dy < line.size * 1.75
        : /^[a-zà-ÿ]/.test(first) && !/[.!?:]\s*$/.test(text.text)); // next column or page
    if (flows) joinLine(text);
    else { text = new Text(); items.push({ type: 'text', text, heading: line.size }); }
    line.cells.forEach((cell, k) => { if (k) text.space(); addCell(text, cell); });
    prev = line;
  }
  return items;
}

function joinLine(text) {
  if (/[a-zà-ÿ]-$/i.test(text.text)) text.dropLast(); else text.space();
}
