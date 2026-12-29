import { loadFile, loadMarkdownText, PAGE_WIDTH } from './load.js';
import { buildSegments } from './segments.js';

const $ = (id) => document.getElementById(id);
const view = $('view'), content = $('content');
const synth = window.speechSynthesis;

const DEFAULTS = { voice: '', chosen: false, rate: 1, pitch: 1, size: 18, tables: 'natural', code: 'skip' };
const settings = { ...DEFAULTS };
try { Object.assign(settings, JSON.parse(localStorage.getItem('reader') || '{}')); } catch { /* use defaults */ }
if (!['natural', 'full', 'skip'].includes(settings.tables)) settings.tables = 'natural';
const save = () => { try { localStorage.setItem('reader', JSON.stringify(settings)); } catch { /* private mode */ } };

let doc = null;       // { root, items? }
let segs = [];        // everything to be spoken, in order
let current = 0;
let resumeAt = 0;     // character in the current segment to continue from
let playing = false;
let turn = 0;         // raised whenever speech is interrupted, so late events are ignored
let voices = [];
let nodeIndex = new Map();
let utterance = null; // kept so the browser does not discard it mid-sentence
let timer = 0;
let retries = 0;

// ---------- speech ----------

const selectedVoice = () => voices.find((v) => v.voiceURI === settings.voice);

function stopSpeech() {
  turn++;
  clearTimeout(timer);
  synth.cancel();
}

function speak() {
  stopSpeech();
  const seg = segs[current];
  if (!seg) return finish();
  const mine = turn;
  const from = resumeAt;
  const u = utterance = new SpeechSynthesisUtterance(seg.spoken.slice(from));
  const voice = selectedVoice();
  if (voice) { u.voice = voice; u.lang = voice.lang; }
  u.rate = settings.rate;
  u.pitch = settings.pitch;
  if (seg.heading) { u.rate *= 0.93; u.pitch = Math.min(2, u.pitch * 1.04); } // headings sound a little set apart
  let started = false;
  u.onstart = () => { started = true; retries = 0; clearTimeout(timer); };
  u.onboundary = (e) => {
    if (mine !== turn || (e.name && e.name !== 'word')) return;
    resumeAt = from + e.charIndex;
    markWord(seg, resumeAt);
  };
  u.onend = () => {
    if (mine !== turn) return;
    clearTimeout(timer);
    if (!started) {
      // Some built-in browser panes list voices but end every line at once, in silence.
      pause();
      return message(`This browser window cannot play speech. Open ${location.origin + location.pathname} in Edge or Chrome.`);
    }
    resumeAt = 0;
    if (current >= segs.length - 1) return finish();
    timer = setTimeout(() => { if (mine === turn) { current++; show(); speak(); } }, seg.pause / settings.rate);
  };
  u.onerror = (e) => {
    if (mine !== turn || e.error === 'interrupted' || e.error === 'canceled') return;
    clearTimeout(timer);
    // Online voices drop a request now and then, so try again before giving up.
    if (e.error !== 'not-allowed' && retries < 4) {
      retries++;
      timer = setTimeout(() => { if (mine === turn) speak(); }, 250 * retries);
      return;
    }
    retries = 0;
    setPlaying(false);
    message(e.error === 'not-allowed' ? 'Press play to start reading.'
      : voice && !voice.localService ? 'This online voice is not responding. Check your connection or choose another voice.'
        : 'The voice stopped with an error. Choose another voice and press play.');
  };
  // Some voices fail without reporting anything.
  timer = setTimeout(() => {
    if (mine !== turn) return;
    pause();
    message('The voice did not start. Choose another voice and press play.');
  }, 10000);
  synth.speak(u);
}

function play() {
  if (!segs.length) return;
  message('');
  if (!voices.length) return message('This browser has no voices installed. Open this page in Edge or Chrome.');
  retries = 0;
  setPlaying(true);
  show();
  speak();
}
function pause() { stopSpeech(); setPlaying(false); }
function finish() { stopSpeech(); setPlaying(false); current = 0; resumeAt = 0; clearMarks(); updatePosition(); }
function setPlaying(on) {
  playing = on;
  $('player').classList.toggle('playing', on);
  $('play').setAttribute('aria-label', on ? 'Pause' : 'Play');
}
function goTo(index, start = playing) {
  current = Math.max(0, Math.min(segs.length - 1, index));
  resumeAt = 0;
  setFollowing(true);
  if (start) play(); else show();
}

// ---------- marking the current line ----------

const canMark = 'highlights' in CSS;
let activeBlock = null;
let following = true;

function clearMarks() {
  if (canMark) { CSS.highlights.delete('line'); CSS.highlights.delete('word'); }
  activeBlock?.classList.remove('active-block');
  activeBlock = null;
}

function show() {
  clearMarks();
  const seg = segs[current];
  if (!seg) return;
  const ranges = seg.text.ranges(seg.start, seg.end);
  if (canMark && ranges.length) CSS.highlights.set('line', new Highlight(...ranges));
  activeBlock = seg.el || (canMark ? null : ranges[0]?.startContainer.parentElement) || null;
  activeBlock?.classList.add('active-block');
  updatePosition();
  if (following) scrollToCurrent();
}

function markWord(seg, at) {
  if (!canMark) return;
  while (at < seg.map.length && seg.map[at] === -1) return CSS.highlights.delete('word');
  const start = seg.map[at];
  if (start === undefined) return;
  const length = seg.text.text.slice(start, seg.end).match(/^\s*\S+/)?.[0].length || 1;
  const ranges = seg.text.ranges(start, start + length);
  if (!ranges.length) return;
  const mark = new Highlight(...ranges);
  mark.priority = 1;
  CSS.highlights.set('word', mark);
}

function currentRect() {
  const seg = segs[current];
  return (seg?.text.ranges(seg.start, seg.end)[0] || seg?.el)?.getBoundingClientRect();
}
function scrollToCurrent() {
  const rect = currentRect();
  if (!rect) return;
  const box = view.getBoundingClientRect();
  if (rect.top < box.top + box.height * 0.12 || rect.bottom > box.top + box.height * 0.65) {
    view.scrollBy({ top: rect.top - box.top - box.height * 0.3 });
  }
}
function setFollowing(on) {
  following = on;
  $('follow').hidden = on || !segs.length;
}
// Scrolling by hand means the reader is looking elsewhere, so stop pulling the page back.
for (const type of ['wheel', 'touchmove']) view.addEventListener(type, () => { if (playing) setFollowing(false); }, { passive: true });
$('follow').onclick = () => { setFollowing(true); scrollToCurrent(); };

let charsBefore = [];
function updatePosition() {
  $('seek').max = Math.max(0, segs.length - 1);
  $('seek').value = current;
  for (const id of ['prev', 'play', 'next', 'seek']) $(id).disabled = !segs.length;
  if (!segs.length) { $('position').textContent = ''; return; }
  const left = (charsBefore.at(-1) - charsBefore[current]) / (15 * settings.rate);
  const time = left < 60 ? 'under 1 min left' : `about ${Math.round(left / 60)} min left`;
  $('position').textContent = `Line ${current + 1} of ${segs.length}, ${time}`;
}

// ---------- documents ----------

function rebuild() {
  segs = buildSegments(doc, settings);
  nodeIndex = new Map();
  let total = 0;
  charsBefore = segs.map((s) => { const before = total; total += s.spoken.length + 6; return before; });
  charsBefore.push(total);
  segs.forEach((seg, i) => {
    for (const spot of seg.text.spots) {
      const a = Math.max(seg.start, spot.start), b = Math.min(seg.end, spot.start + spot.length);
      if (a >= b || seg.map.length === 0) continue;
      if (!nodeIndex.has(spot.node)) nodeIndex.set(spot.node, []);
      nodeIndex.get(spot.node).push({ i, from: a - spot.start, to: b - spot.start });
    }
  });
}

let opening = 0;
async function open(name, load) {
  const mine = ++opening;
  pause();
  message('');
  $('empty').hidden = true;
  $('filename').textContent = `Opening ${name}…`;
  try {
    const next = await load();
    if (mine !== opening) return next.dispose?.();
    doc?.dispose?.();
    doc = next;
    content.replaceChildren(doc.root);
    fitPdf();
    view.scrollTo({ top: 0, behavior: 'instant' });
    current = resumeAt = 0;
    clearMarks();
    rebuild();
    setFollowing(true);
    updatePosition();
    $('filename').textContent = name;
    document.title = `${name} - AloudScribe`;
    loadVoices();
    if (segs.length) { play(); warnLanguage(); } else message('There is no text to read in this file.');
  } catch (e) {
    if (mine !== opening) return;
    console.error(e);
    $('filename').textContent = doc ? document.title.replace(/ - AloudScribe$/, '') : '';
    $('empty').hidden = !!doc;
    message(`${name} could not be opened. ${e.message}`);
  }
}
const openFile = (file) => file && open(file.name, () => loadFile(file));

function warnLanguage() {
  const voice = selectedVoice();
  const name = { en: 'English', de: 'German' }[doc.lang];
  if (playing && voice && name && !/multilingual/i.test(voice.name) && voice.lang.slice(0, 2) !== doc.lang) {
    message(`This document looks ${name}. It will sound more natural with a ${name} voice from the list below.`);
  }
}

function message(text) { $('message').textContent = text; $('message').hidden = !text; }

// PDF pages keep one size and are zoomed down to fit narrow windows.
function fitPdf() {
  const pdf = content.querySelector('.pdf');
  if (pdf) pdf.style.zoom = Math.min(1, (view.clientWidth - 34) / PAGE_WIDTH);
}
addEventListener('resize', fitPdf);

$('file').onchange = (e) => { openFile(e.target.files[0]); e.target.value = ''; };
let dragDepth = 0;
addEventListener('dragenter', (e) => { if (e.dataTransfer?.types.includes('Files')) { dragDepth++; $('drop').hidden = false; } });
addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; $('drop').hidden = true; } });
addEventListener('dragover', (e) => e.preventDefault());
addEventListener('drop', (e) => { e.preventDefault(); dragDepth = 0; $('drop').hidden = true; openFile(e.dataTransfer.files[0]); });
addEventListener('paste', (e) => {
  const file = e.clipboardData.files[0];
  const text = e.clipboardData.getData('text/plain');
  if (text.trim()) open('Pasted text', () => loadMarkdownText(text.replace(/\r\n?/g, '\n')));
  else openFile(file);
});

// Click a sentence to read from it.
content.addEventListener('click', (e) => {
  if (e.target.closest('a[href]') || !getSelection().isCollapsed) return;
  let node, offset;
  if (document.caretPositionFromPoint) ({ offsetNode: node, offset } = document.caretPositionFromPoint(e.clientX, e.clientY) || {});
  else { const r = document.caretRangeFromPoint?.(e.clientX, e.clientY); node = r?.startContainer; offset = r?.startOffset; }
  const hits = nodeIndex.get(node);
  if (!hits) return;
  // A header cell is also quoted by later rows, so take the first segment that covers the spot.
  const hit = hits.find((h) => offset >= h.from && offset <= h.to) || hits.find((h) => offset < h.from) || hits.at(-1);
  goTo(hit.i, true);
});

// ---------- controls ----------

$('play').onclick = () => (playing ? pause() : play());
$('prev').onclick = () => goTo(current - 1);
$('next').onclick = () => goTo(current + 1);
$('seek').oninput = (e) => goTo(Number(e.target.value));
$('seek').onpointerdown = () => { if (playing) { pause(); addEventListener('pointerup', () => play(), { once: true }); } };

addEventListener('keydown', (e) => {
  if (e.key === 'Escape') $('options').open = false;
  if (e.ctrlKey || e.metaKey || e.altKey || e.target.closest('input, select, button, summary, a')) return;
  const action = { ' ': $('play'), ArrowLeft: $('prev'), ArrowRight: $('next') }[e.key];
  if (action && segs.length) { e.preventDefault(); action.click(); }
});
addEventListener('pointerdown', (e) => { if (!e.target.closest('#options')) $('options').open = false; });

function changeSpeech() {
  save();
  updatePosition();
  if (playing) return speak(); // carry on from the same word
  // Let the new voice introduce itself.
  stopSpeech();
  const voice = selectedVoice();
  if (!voice) return;
  const u = utterance = new SpeechSynthesisUtterance(segs[current]?.spoken.slice(0, 90) || 'This is how I sound.');
  u.voice = voice; u.lang = voice.lang; u.rate = settings.rate; u.pitch = settings.pitch;
  synth.speak(u);
}
const showRate = () => { $('rateOut').textContent = `${Number(settings.rate).toFixed(1)}×`; };
const showSize = () => document.documentElement.style.setProperty('--size', `${settings.size}px`);

$('rate').oninput = (e) => { settings.rate = Number(e.target.value); showRate(); };
$('rate').onchange = changeSpeech;
$('pitch').oninput = (e) => { settings.pitch = Number(e.target.value); };
$('pitch').onchange = changeSpeech;
$('voice').onchange = (e) => { settings.voice = e.target.value; settings.chosen = true; message(''); changeSpeech(); };
$('size').oninput = (e) => { settings.size = Number(e.target.value); showSize(); save(); };
for (const id of ['tables', 'code']) {
  $(id).onchange = (e) => {
    settings[id] = e.target.value;
    save();
    if (!doc) return;
    const was = playing;
    pause();
    const old = segs[current];
    const place = (s) => s?.text.ranges(s.start, s.end)[0]
      || (s?.el && (() => { const r = document.createRange(); r.selectNode(s.el); return r; })());
    const here = place(old);
    rebuild();
    const found = here ? segs.findIndex((s) => { const r = place(s); return r && r.compareBoundaryPoints(Range.START_TO_START, here) >= 0; }) : 0;
    current = found < 0 ? Math.max(0, segs.length - 1) : found;
    resumeAt = 0;
    if (was) play(); else show();
  };
}
for (const id of ['rate', 'pitch', 'size', 'tables', 'code']) $(id).value = settings[id];

function loadVoices() {
  voices = synth.getVoices();
  if (!voices.length) return;
  const mine = navigator.languages.map((l) => l.slice(0, 2));
  const rank = (lang) => { const i = mine.indexOf(lang); return i < 0 ? 99 : i; };
  // Edge lists its online voices first and the ones on this computer a moment later,
  // so keep choosing until the user has picked one.
  if (!settings.chosen) {
    const wanted = ['en', 'de'].includes(doc?.lang) ? doc.lang : mine[0];
    const inLanguage = (code) => voices.filter((v) => v.lang.slice(0, 2) === code);
    const own = inLanguage(wanted).some((v) => v.localService) ? inLanguage(wanted) : inLanguage(mine[0]);
    // A voice on this computer keeps the document private until another is chosen.
    settings.voice = (own.find((v) => v.localService && v.default) || own.find((v) => v.localService) || own[0] || voices.find((v) => v.default) || voices[0]).voiceURI;
  }
  const names = new Intl.DisplayNames(['en'], { type: 'language' });
  const languageName = (code) => { try { return names.of(code.replace('_', '-')) || code; } catch { return code; } };
  const groups = Map.groupBy ? Map.groupBy(voices, (v) => v.lang) : voices.reduce((m, v) => m.set(v.lang, [...(m.get(v.lang) || []), v]), new Map());
  const sorted = [...groups].sort(([a], [b]) => rank(a.slice(0, 2)) - rank(b.slice(0, 2)) || (b === navigator.language) - (a === navigator.language) || languageName(a).localeCompare(languageName(b)));
  $('voice').replaceChildren(...sorted.map(([lang, list]) => {
    const group = document.createElement('optgroup');
    group.label = languageName(lang);
    for (const v of list) {
      const name = v.name.replace(/^(Microsoft|Google)\s+/, '').replace(/\s+-\s+.*$/, '').replace(/\s*Online\s*/, ' ');
      group.append(new Option(v.localService ? name : `${name}, online`, v.voiceURI));
    }
    return group;
  }));
  $('voice').value = settings.voice; // stays blank if the chosen voice is not in this browser
}
loadVoices();
synth.addEventListener?.('voiceschanged', loadVoices);
addEventListener('pagehide', () => synth.cancel());

showRate();
showSize();
updatePosition();
