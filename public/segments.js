// Decides what is said, in what order, and which text on the page each part belongs to.

import { LANGS, detectLanguage, speakable } from './speech.js';

// Text gathered from several DOM text nodes, remembering where every character came from.
export class Text {
  text = '';
  spots = [];
  add(node) {
    if (!node.data) return;
    this.spots.push({ node, start: this.text.length, length: node.data.length });
    this.text += node.data.replace(/[\s\u00ad]/g, ' ');
  }
  addPre(node) {
    if (!node.data) return;
    this.spots.push({ node, start: this.text.length, length: node.data.length });
    this.text += node.data;
  }
  space() { if (this.text && !/\s$/.test(this.text)) this.text += ' '; }
  newline() { if (this.text && !this.text.endsWith('\n')) this.text += '\n'; }
  // Copies another text onto the end and returns where it starts.
  append(other) {
    this.space();
    const base = this.text.length;
    for (const spot of other.spots) this.spots.push({ ...spot, start: spot.start + base });
    this.text += other.text;
    return base;
  }
  dropLast() { this.text = this.text.slice(0, -1); this.spots.at(-1).length--; }
  ranges(from, to) {
    const out = [];
    for (const { node, start, length } of this.spots) {
      const a = Math.max(from, start), b = Math.min(to, start + length);
      if (a >= b || !node.isConnected) continue;
      const range = document.createRange();
      range.setStart(node, a - start);
      range.setEnd(node, b - start);
      out.push(range);
    }
    return out;
  }
}

// ---------- splitting into lines ----------

const segmenter = new Intl.Segmenter(undefined, { granularity: 'sentence' });
const ABBREVIATION = /(?:^|[\s(])(?:Dr|Mr|Mrs|Ms|Prof|St|vs|etc|e\.g|i\.e|z\.B|d\.h|bzw|ca|cf|Fig|No|Nr|Vol|pp?|al|approx|[A-Z])\.\s*$/;
const MAX_LINE = 260;

export function sentences(text) {
  const out = [];
  for (const { segment, index } of segmenter.segment(text)) {
    const prev = out.at(-1);
    const before = prev && text.slice(prev[0], prev[1]);
    // Not a real sentence end: inside a web address, after an abbreviation, or after a list number.
    if (prev && (!/\s$/.test(before) || ABBREVIATION.test(before) || /^\s*\(?\w{1,3}[.)]\s*$/.test(before))) prev[1] = index + segment.length;
    else out.push([index, index + segment.length]);
  }
  return out.flatMap(([a, b]) => {
    const parts = [];
    while (b - a > MAX_LINE) {
      const window = text.slice(a, a + MAX_LINE);
      let cut = Math.max(window.lastIndexOf('; '), window.lastIndexOf(', '), window.lastIndexOf(': ')) + 1;
      if (cut < 80) cut = window.lastIndexOf(' ') + 1;
      if (cut < 80) cut = MAX_LINE;
      parts.push([a, a + cut]);
      a += cut;
    }
    return [...parts, [a, b]];
  }).map(([a, b]) => {
    while (a < b && /\s/.test(text[a])) a++;
    while (b > a && /\s/.test(text[b - 1])) b--;
    return [a, b];
  });
}

let L = LANGS.en;

const hasWords = (s) => /[\p{L}\p{N}]/u.test(s);

// Builds one spoken line out of words of ours and words from the page.
class Line {
  spoken = '';
  map = [];
  text = new Text();
  say(words) { this.spoken += words; for (let i = 0; i < words.length; i++) this.map.push(-1); return this; }
  read(source, from = 0, to = source.text.length) {
    const base = this.text.append(source);
    const { spoken, map } = speakable(source.text.slice(from, to), base + from, L);
    this.spoken += spoken;
    this.map.push(...map);
    return this;
  }
  done(pause, el = null) {
    return { spoken: this.spoken, map: this.map, text: this.text, start: 0, end: this.text.text.length, el, pause };
  }
}

const remark = (spoken, el, pause = 400) => (hasWords(spoken) ? [new Line().say(spoken).done(pause, el)] : []);

function textSegments(text, { prefix = '', suffix = '', pause = 400, heading = false } = {}) {
  const segs = [];
  for (const [start, end] of sentences(text.text)) {
    const { spoken, map } = speakable(text.text.slice(start, end), start, L);
    if (!hasWords(spoken)) continue;
    const lead = segs.length ? '' : prefix;
    segs.push({ spoken: lead + spoken, map: [...Array(lead.length).fill(-1), ...map], text, start, end, el: null, pause: 0, heading });
  }
  const last = segs.at(-1);
  if (last) {
    if (suffix) last.spoken = last.spoken.replace(/[.\s]+$/, '') + suffix;
    last.pause = pause;
  }
  return segs;
}

// ---------- tables ----------
// A person says once what a table is about, then talks through it a row at a time. Column
// names come back only where a value would be unclear without one.

const clean = (t) => (t ? t.text.replace(/\s+/g, ' ').trim() : '');
const isNumber = (s) => /^[^\p{L}]*\d[^\p{L}]*$/u.test(s);
const isBlank = (s) => !s || /^(?:[-–—.]+|n\/?a|none|null)$/i.test(s);
const isYesNo = (s) => /^(?:yes|no|ja|nein|true|false|[✓✔✅☑✗✘❌☒x]\uFE0F?)$/i.test(s);
const LONG_CELL = 140;

function looksLikeHeader(rows) {
  if (rows.length < 2) return false;
  const first = rows[0].map(clean);
  return first.every((s) => s && !isNumber(s) && s.length < 60) && new Set(first).size === first.length;
}

// rows: arrays of Text (or null). A merged cell appears as the same Text in each place it covers.
function tableSegments({ el, caption, header, rows }, mode) {
  rows = rows.filter((r) => r.some((c) => clean(c)));
  const width = Math.max(header?.length || 0, ...rows.map((r) => r.length));
  const title = caption?.replace(/[.:]$/, '');
  if (mode === 'skip') {
    const line = new Line().say(L.tableSkip(title));
    if (!el) (header || rows[0] || []).forEach((c) => c && line.text.append(c));
    return hasWords(line.spoken) ? [line.done(500, el)] : [];
  }

  // A plain 1, 2, 3 column only numbers the rows, so nobody says it.
  const values = (c) => rows.map((r) => clean(r[c]));
  const serial = width > 2 && rows.length > 1 && values(0).every((v, i) => v === String(i + 1)) ? 1 : 0;
  const columns = Array.from({ length: width - serial }, (_, i) => i + serial);
  const names = columns.reduce((all, c) => {
    const said = header?.[c] ? speakable(clean(header[c]), 0, L).spoken.replace(/\s*\([^)]*\)/g, '').replace(/[:.]$/, '').trim() : '';
    all[c] = hasWords(said) ? L.label(said) : '';
    return all;
  }, []);
  const numeric = columns.reduce((all, c) => {
    const filled = values(c).filter((v) => !isBlank(v));
    all[c] = filled.length > 0 && filled.every(isNumber);
    return all;
  }, []);
  // Gaps in a mostly empty or a yes/no column are normal, so they pass without comment.
  const optional = columns.reduce((all, c) => {
    const filled = values(c).filter((v) => !isBlank(v));
    all[c] = filled.length <= rows.length / 2 || filled.every(isYesNo);
    return all;
  }, []);
  const numericCount = columns.slice(1).filter((c) => numeric[c]).length;

  const intro = new Line();
  if (header && columns.some((c) => names[c])) {
    intro.say(L.tableStart(title));
    const shown = [...new Set(columns.map((c) => header[c]).filter((c) => clean(c)))];
    shown.forEach((cell, i) => {
      if (i) intro.say(i === shown.length - 1 ? (shown.length > 2 ? L.and : L.and.replace(',', '')) : ', ');
      const end = cell.text.replace(/[\s:.]+$/, '').length;
      intro.read(cell, 0, end);
    });
    intro.say(`${rows.length > 12 ? L.tableLong(rows.length) : ''}.`);
  } else intro.say(L.tablePlain(title, columns.length));
  const segs = hasWords(intro.spoken) ? [intro.done(500, intro.text.spots.length ? null : el)] : [];

  let above = [];
  rows.forEach((row, r) => {
    const unique = new Set(row.filter(Boolean));
    if (unique.size === 1 && width > 1 && row.length === width && row.every(Boolean)) {
      segs.push(...textSegments(row[0], { pause: 450 })); // a heading row inside the table
      above = [];
      return;
    }
    const remind = r % 10 === 0;
    const seen = new Set();
    let line = new Line();
    const phrases = [];
    const long = [];
    columns.forEach((c, position) => {
      const cell = row[c], value = clean(cell), name = names[c];
      if (cell && seen.has(cell)) return;
      if (cell) seen.add(cell);
      if (position === 0) {
        // A merged first cell was already said with the row above.
        if (L.total && r === rows.length - 1 && /^(?:grand )?totals?$/i.test(value)) phrases.push((l) => { l.say(L.total); l.text.append(cell); });
        else if (!isBlank(value) && cell !== above[c]) phrases.push((l) => l.read(cell, 0, cell.text.replace(/[\s.:]+$/, '').length));
        return;
      }
      if (isBlank(value)) {
        const missing = name && !optional[c] ? L.missing(name) : '';
        if (missing) phrases.push((l) => { l.say(missing); if (cell) l.text.append(cell); });
        return;
      }
      if (value.length > LONG_CELL) { long.push([cell, name]); return; }
      const start = cell.text.search(/\S/), end = cell.text.replace(/[\s.]+$/, '').length;
      const label = name ? `${name}: ` : '';
      if (mode === 'full') { phrases.push((l) => l.say(label).read(cell, start, end)); return; }
      if (name && L.change.test(name) && /^[+\-−]\s?\d/.test(value)) {
        const phrase = (l) => l.say(value[0] === '+' ? L.up : L.down).read(cell, start + 1, end);
        phrase.plain = true;
        phrases.push(phrase);
        return;
      }
      const unit = name && /^[\d.,\s]+$/.test(value) ? L.unit(name, value) : null;
      if (unit) { phrases.push((l) => l.read(cell, start, end).say(unit)); return; }
      const needed = columns.length > 2 && (remind || isYesNo(value) || (numeric[c] && numericCount > 1) || columns.length > 5);
      phrases.push((l) => l.say(needed ? label : '').read(cell, start, end));
    });
    above = row;

    phrases.forEach((phrase, i) => {
      if (i) {
        if (line.spoken.length > MAX_LINE) { segs.push(line.say(',').done(0)); line = new Line(); }
        else if (mode === 'full') line.say('. ');
        else if (columns.length === 2) line.say(': ');
        else if (i === phrases.length - 1 && i > 1 && !phrase.plain && !long.length) line.say(L.and);
        else line.say(', ');
      }
      phrase(line);
    });
    if (line.spoken) segs.push(line.say('.').done(350));
    for (const [cell, name] of long) {
      segs.push(...textSegments(cell, { prefix: name && (remind || columns.length > 3 || mode === 'full') ? `${name}: ` : '', pause: 350 }));
    }
  });
  if (segs.length) segs.at(-1).pause = 700;
  return segs;
}

// Lays the cells out on a grid so merged cells line up with the right column names.
function readTable(table) {
  const grid = [];
  const trs = [...table.rows];
  trs.forEach((tr, r) => {
    grid[r] ||= [];
    let c = 0;
    for (const cell of tr.cells) {
      while (grid[r][c]) c++;
      const text = collect(cell);
      const down = Math.min(cell.rowSpan || trs.length, trs.length - r);
      for (let y = 0; y < down; y++) for (let x = 0; x < cell.colSpan; x++) (grid[r + y] ||= [])[c + x] = text;
      c += cell.colSpan;
    }
  });
  const rows = grid.map((row) => Array.from(row, (c) => c || null));
  let headerRows = trs.filter((tr) => tr.parentElement.tagName === 'THEAD').length;
  if (!headerRows && trs.length > 1 && trs[0].cells.length && [...trs[0].cells].every((c) => c.tagName === 'TH')) headerRows = 1;
  if (!headerRows && looksLikeHeader(rows)) headerRows = 1;
  return {
    el: table,
    caption: table.caption?.textContent.trim(),
    header: headerRows ? rows[headerRows - 1] : null,
    rows: rows.slice(headerRows),
  };
}

// ---------- walking the page ----------

const BLOCK = 'ADDRESS ARTICLE ASIDE BLOCKQUOTE CENTER DD DETAILS DIV DL DT FIELDSET FIGCAPTION FIGURE FOOTER H1 H2 H3 H4 H5 H6 HEADER HR LI MAIN NAV OL P PRE SECTION SUMMARY TABLE UL';
const BLOCKS = new Set(BLOCK.split(' '));
const BLOCK_SELECTOR = BLOCK.toLowerCase().split(' ').join(',');

function collect(node, text = new Text()) {
  for (const child of node.childNodes) {
    if (child.nodeType === Node.TEXT_NODE) text.add(child);
    else if (child.nodeType !== Node.ELEMENT_NODE) continue;
    else if (child.tagName === 'BR') text.newline();
    else {
      const block = BLOCKS.has(child.tagName) || child.tagName === 'TR' || child.tagName === 'TD';
      if (block) text.newline();
      collect(child, text);
      if (block) text.newline();
    }
  }
  return text;
}

const CODE_NAMES = { js: 'JavaScript', ts: 'TypeScript', py: 'Python', cs: 'C sharp', csharp: 'C sharp', cpp: 'C plus plus', sh: 'shell', bash: 'shell', ps1: 'PowerShell', json: 'JSON', yml: 'YAML', yaml: 'YAML', html: 'HTML', css: 'CSS', sql: 'SQL', java: 'Java', python: 'Python', javascript: 'JavaScript', typescript: 'TypeScript', powershell: 'PowerShell' };

function codeSegments(pre, mode) {
  const text = new Text();
  const walker = document.createTreeWalker(pre, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) text.addPre(walker.currentNode);
  const whole = 'read' in pre.dataset;
  const count = text.text.trim().split('\n').length;
  const segs = whole ? [] : remark(L.code(count, CODE_NAMES[pre.dataset.lang]), pre);
  if (whole || mode === 'read') {
    let at = 0;
    for (const row of text.text.split('\n')) {
      for (const [a, b] of row.length > MAX_LINE ? sentences(row) : [[0, row.length]]) {
        const { spoken, map } = speakable(row.slice(a, b), at + a, L);
        if (hasWords(spoken)) segs.push({ spoken, map, text, start: at + a, end: at + b, el: null, pause: 120 });
      }
      at += row.length + 1;
    }
  }
  return segs;
}

// Alt text such as "image1.png" tells a listener nothing.
const isRealDescription = (alt) => hasWords(alt) && !/^\S+\.(?:png|jpe?g|gif|svg|webp|bmp)$/i.test(alt.trim());

function walk(parent, segs, settings, prefix = '') {
  let run = new Text();
  let images = [];
  let suffix = '';
  const heading = /^H[1-6]$/.test(parent.tagName);
  const inList = parent.tagName === 'LI';
  const flush = () => {
    const made = textSegments(run, { prefix, suffix, heading, pause: heading ? 600 : inList ? 300 : 450 });
    if (made.length) {
      prefix = suffix = '';
      if (heading && segs.length) segs.at(-1).pause = Math.max(segs.at(-1).pause, 900); // a breath before a new section
    }
    segs.push(...made);
    for (const img of images) segs.push(...remark(L.image(img.alt.trim().replace(/\.$/, '')), img));
    run = new Text();
    images = [];
  };
  const inline = (node) => {
    if (node.nodeType === Node.TEXT_NODE) return run.add(node);
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    if (node.tagName === 'BR') return run.newline();
    if (node.tagName === 'IMG') { if (isRealDescription(node.alt)) images.push(node); return; }
    if (node.tagName === 'INPUT') { suffix = node.checked ? L.done : L.todo; return; }
    if (node.tagName === 'SUP' && /^\W*\d{1,3}\W*$/.test(node.textContent) && node.querySelector('a')) return; // footnote number
    node.childNodes.forEach(inline);
  };
  for (const child of parent.childNodes) {
    const isElement = child.nodeType === Node.ELEMENT_NODE;
    if (!isElement || (!BLOCKS.has(child.tagName) && !child.querySelector(BLOCK_SELECTOR))) { inline(child); continue; }
    flush();
    if (child.tagName === 'PRE') { if (!('silent' in child.dataset)) segs.push(...codeSegments(child, settings.code)); }
    else if (child.tagName === 'TABLE') {
      const table = readTable(child);
      const total = table.rows.length + (table.header ? 1 : 0);
      const isLayout = total < 2 || !table.rows.some((r) => r.length > 1);
      if (isLayout) { for (const tr of child.rows) for (const cell of tr.cells) walk(cell, segs, settings); }
      else segs.push(...tableSegments(table, settings.tables));
    } else if (child.tagName === 'LI' && parent.tagName === 'OL') {
      const index = [...parent.children].filter((n) => n.tagName === 'LI').indexOf(child);
      walk(child, segs, settings, `${(parent.start || 1) + index}. `);
    } else { walk(child, segs, settings, prefix); if (inList) prefix = ''; }
  }
  flush();
}

export function buildSegments(doc, settings) {
  doc.lang ||= detectLanguage(doc.root.textContent);
  L = LANGS[doc.lang];
  const segs = [];
  if (!doc.items) walk(doc.root, segs, settings);
  else {
    for (const item of doc.items) {
      if (item.type === 'text') segs.push(...textSegments(item.text));
      else {
        const header = looksLikeHeader(item.rows) ? item.rows[0] : null;
        segs.push(...tableSegments({ header, rows: header ? item.rows.slice(1) : item.rows }, settings.tables));
      }
    }
  }
  return segs;
}
