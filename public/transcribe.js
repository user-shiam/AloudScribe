const $ = (id) => document.getElementById(id);
const video = $('video');
let file = null, segments = [], job = null, url = '', duration = 0;

const clock = (t) => {
  const s = Math.floor(t), h = Math.floor(s / 3600);
  return `${h ? h + ':' : ''}${String(Math.floor(s / 60) % 60).padStart(h ? 2 : 1, '0')}:${String(s % 60).padStart(2, '0')}`;
};
function message(text) { $('message').textContent = text; $('message').hidden = !text; }

try { $('words').value = localStorage.getItem('transcribe-words') || ''; } catch { /* private mode */ }

const isAudio = (f) => /^audio\//.test(f.type) || /\.(mp3|m4a|wav|aac|flac|ogg|oga|opus|wma|amr|aiff?)$/i.test(f.name);

function choose(next) {
  if (!next) return;
  if (segments.length && !confirm('Replace the current transcript? Save it first if you need it.')) return;
  job?.abort();
  previewJob?.abort();
  file = next;
  $('note').hidden = true;
  segments = [];
  URL.revokeObjectURL(url);
  url = URL.createObjectURL(file);
  video.src = url;
  video.classList.toggle('sound', isAudio(file));
  $('filename').textContent = file.name;
  $('start').disabled = false;
  $('setup').hidden = false;
  $('work').hidden = true;
  message('');
}
$('file').onchange = (e) => { choose(e.target.files[0]); e.target.value = ''; };
addEventListener('dragover', (e) => e.preventDefault());
addEventListener('drop', (e) => { e.preventDefault(); choose(e.dataTransfer.files[0]); });

$('setup').onsubmit = async (e) => {
  e.preventDefault();
  if (!file) return;
  try { localStorage.setItem('transcribe-words', $('words').value); } catch { /* private mode */ }
  const mine = job = new AbortController();
  segments = [];
  duration = 0;
  $('lines').replaceChildren();
  message('');
  $('setup').hidden = $('actions').hidden = true;
  $('work').hidden = $('bar').hidden = $('cancel').hidden = false;
  $('bar').removeAttribute('value');
  $('status').textContent = 'Preparing the file';
  const query = new URLSearchParams({ model: $('model').value, words: $('words').value, fillers: $('fillers').checked ? '1' : '0' });
  try {
    const res = await fetch(`/api/transcribe?${query}`, { method: 'POST', body: file, headers: { 'X-Reader': '1' }, signal: mine.signal });
    if (!res.ok) throw new Error(await res.text());
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    let rest = '', done = false;
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      const rows = (rest + chunk.value).split('\n');
      rest = rows.pop();
      for (const row of rows) if (row.trim()) done = handle(JSON.parse(row)) || done;
    }
    if (!done) throw new Error('Transcription stopped early. The text so far is kept.');
    finish(segments.length ? `Finished: ${segments.length} lines. Click the text to correct it.` : 'No speech was found in this file.');
  } catch (error) {
    if (mine !== job) return;
    if (error.name !== 'AbortError') message(error instanceof TypeError ? 'The server is not responding. Is AloudScribe still running?' : error.message);
    if (segments.length) finish('Stopped. The text so far is kept.');
    else { $('work').hidden = true; $('setup').hidden = false; }
  }
};

function handle(data) {
  if (data.type === 'status') $('status').textContent = data.text;
  else if (data.type === 'info') duration = data.duration;
  else if (data.type === 'segment') addLine(data);
  else if (data.type === 'error') throw new Error(data.text);
  return data.type === 'done';
}

function addLine(seg) {
  if (duration) seg.end = Math.min(seg.end, duration);
  segments.push(seg);
  const li = document.createElement('li');
  const time = document.createElement('button');
  time.type = 'button';
  time.textContent = clock(seg.start);
  time.title = 'Play from here';
  time.onclick = () => { video.currentTime = seg.start; video.play().catch(() => {}); };
  const text = document.createElement('span');
  text.contentEditable = 'plaintext-only';
  text.spellcheck = true;
  text.textContent = seg.text;
  text.oninput = () => { seg.text = text.textContent.replace(/\s+/g, ' ').trim(); };
  li.append(time, text);
  $('lines').append(li);
  if (duration) {
    $('bar').value = seg.end / duration;
    $('status').textContent = `Transcribed ${clock(seg.end)} of ${clock(duration)}`;
  }
}

function finish(text) {
  $('status').textContent = text;
  $('bar').hidden = $('cancel').hidden = true;
  $('actions').hidden = false;
  for (const b of $('actions').children) b.hidden = !segments.length && b.dataset.do !== 'again';
}
$('cancel').onclick = () => job?.abort();
// Phones often record in HEVC, which many browsers play as sound only or not at all.
// Neither case is reliably reported as an error, so a video with no picture size counts too.
video.onerror = () => makePreview();
video.onloadedmetadata = () => {
  if (video.videoWidth || !file) return;
  if (previewOf === file) video.classList.add('sound'); // the copy has no picture either
  else if (!isAudio(file)) makePreview();
};
let previewOf = null, previewJob = null;
async function makePreview() {
  if (!file || previewOf === file) return;
  const source = previewOf = file;
  previewJob?.abort();
  previewJob = new AbortController();
  $('note').hidden = false;
  $('note').textContent = 'Your browser cannot play this format. Making a copy it can play…';
  try {
    const res = await fetch('/api/preview', { method: 'POST', body: source, headers: { 'X-Reader': '1' }, signal: previewJob.signal });
    if (!res.ok) throw new Error();
    const blob = await res.blob();
    if (source !== file) return;
    const at = video.currentTime, playing = !video.paused;
    URL.revokeObjectURL(url);
    video.src = url = URL.createObjectURL(blob);
    video.currentTime = at;
    if (playing) video.play().catch(() => {});
    $('note').hidden = true;
  } catch {
    if (source === file) $('note').textContent = 'This file cannot be played here, but it can still be transcribed.';
  }
}
video.ontimeupdate = () => {
  const now = segments.findLastIndex((s) => s.start <= video.currentTime + 0.05);
  [...$('lines').children].forEach((li, i) => {
    const on = i === now;
    if (on && !li.classList.contains('now') && !video.paused) li.scrollIntoView({ block: 'nearest' });
    li.classList.toggle('now', on);
  });
};

// A pause of more than 1.5 seconds starts a new paragraph.
function paragraphs() {
  const out = [];
  let end = -Infinity;
  for (const s of segments) {
    if (!s.text) continue;
    if (s.start - end > 1.5 || !out.length) out.push(s.text); else out[out.length - 1] += ' ' + s.text;
    end = s.end;
  }
  return out;
}
function srt() {
  const stamp = (t) => {
    const ms = Math.round(t * 1000), p = (n, l = 2) => String(n).padStart(l, '0');
    return `${p(Math.floor(ms / 3600000))}:${p(Math.floor(ms / 60000) % 60)}:${p(Math.floor(ms / 1000) % 60)},${p(ms % 1000, 3)}`;
  };
  return segments.filter((s) => s.text).map((s, i) => `${i + 1}\n${stamp(s.start)} --> ${stamp(s.end)}\n${s.text}\n`).join('\n');
}
async function docx() {
  if (!window.JSZip) {
    await new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = '/lib/jszip/dist/jszip.min.js';
      s.onload = resolve; s.onerror = reject;
      document.head.append(s);
    });
  }
  const esc = (t) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  const zip = new window.JSZip();
  zip.file('[Content_Types].xml', `${head}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`);
  zip.file('_rels/.rels', `${head}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`);
  zip.file('word/document.xml', `${head}<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${paragraphs().map((p) => `<w:p><w:pPr><w:spacing w:after="160"/></w:pPr><w:r><w:t xml:space="preserve">${esc(p)}</w:t></w:r></w:p>`).join('')}</w:body></w:document>`);
  return zip.generateAsync({ type: 'blob' });
}
function save(content, ext) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(content instanceof Blob ? content : new Blob([content], { type: 'text/plain;charset=utf-8' }));
  a.download = `${file.name.replace(/\.[^.]+$/, '')}.${ext}`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}
const text = () => paragraphs().join('\n\n');
const actions = {
  read() {
    sessionStorage.setItem('transcript', JSON.stringify({ name: `${file.name.replace(/\.[^.]+$/, '')} transcript.txt`, text: text() }));
    window.open('/', '_blank'); // a new tab keeps the video and transcript here
  },
  async copy() { await navigator.clipboard.writeText(text()); $('status').textContent = 'Copied.'; },
  txt() { save(text(), 'txt'); },
  async docx() { save(await docx(), 'docx'); },
  srt() { save(srt(), 'srt'); },
  again() { video.pause(); $('work').hidden = true; $('setup').hidden = false; },
};
$('actions').onclick = async (e) => {
  try { await actions[e.target.dataset.do]?.(); } catch { message('That did not work. Try again.'); }
};
addEventListener('beforeunload', (e) => { if (segments.length) e.preventDefault(); });
