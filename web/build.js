// Builds the web version (documents only) into site/. It runs without a server, under any path.
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const SITE = path.join(ROOT, 'site');
const PAGES = ['app.js', 'load.js', 'segments.js', 'speech.js', 'style.css', 'transcribe.css', 'icon.svg'];
const LIBS = {
  dompurify: ['dist/purify.es.mjs', 'LICENSE'],
  marked: ['lib/marked.esm.js', 'LICENSE'],
  mammoth: ['mammoth.browser.min.js', 'LICENSE'],
  jszip: ['dist/jszip.min.js', 'LICENSE.markdown'],
  xlsx: ['dist/xlsx.full.min.js', 'LICENSE'],
  'pdfjs-dist': ['legacy/build/pdf.min.mjs', 'legacy/build/pdf.worker.min.mjs', 'cmaps', 'standard_fonts', 'wasm', 'iccs', 'LICENSE'],
};
// GitHub Pages cannot send this as a header, so the pages carry it themselves.
const CSP = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; "
  + "img-src 'self' data: blob:; font-src 'self' data: blob:; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'none'";

function edit(html, changes) {
  for (const [from, to] of changes) {
    if (html.split(from).length !== 2) throw new Error(`Expected once in the page: ${from}`);
    html = html.replace(from, () => to);
  }
  return html;
}

await rm(SITE, { recursive: true, force: true });
await mkdir(SITE);
for (const file of PAGES) await cp(path.join(ROOT, 'public', file), path.join(SITE, file));
for (const [lib, files] of Object.entries(LIBS)) {
  for (const file of files) await cp(path.join(ROOT, 'node_modules', lib, file), path.join(SITE, 'lib', lib, file), { recursive: true });
}
await cp(path.join(ROOT, 'LICENSE'), path.join(SITE, 'LICENSE'));
await cp(path.join(ROOT, 'web', 'transcribe.html'), path.join(SITE, 'transcribe.html'));
const index = (await readFile(path.join(ROOT, 'public', 'index.html'), 'utf8')).replace(/\r\n/g, '\n');
await writeFile(path.join(SITE, 'index.html'), edit(index, [
  ['<html lang="en">', '<html lang="en" data-hosted>'],
  ['<meta charset="utf-8">', `<meta charset="utf-8">\n<meta http-equiv="Content-Security-Policy" content="${CSP}">\n<meta name="description" content="Open a document and listen to it. Read documents aloud in your browser.">`],
  ['plain text and code</p>', 'plain text and code</p>\n    <p class="formats">Your document opens in this browser and is not uploaded to this site. Voices marked “online” send the text to the browser maker’s speech service.</p>'],
  ['<script type="module" src="transcript-handoff.js"></script>\n', ''],
]));
await writeFile(path.join(SITE, '.nojekyll'), '');
console.log('Built site/');
