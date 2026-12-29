// Local-only server: static files, the parsing libraries, and old .doc conversion.
import http from 'node:http';
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { exec } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import WordExtractor from 'word-extractor';
import { preview, transcribe } from './transcribe-api.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 4310;
const MAX_DOC = 50 * 1024 * 1024;
const LIBS = ['marked', 'dompurify', 'mammoth', 'pdfjs-dist', 'jszip', 'xlsx'];
const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json', '.wasm': 'application/wasm', '.svg': 'image/svg+xml',
};
const CSP = [
  "default-src 'self'", "script-src 'self' 'wasm-unsafe-eval'", "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:", "media-src 'self' blob:", "font-src 'self' data: blob:", "worker-src 'self' blob:",
  "object-src 'none'", "base-uri 'none'", "form-action 'none'",
].join('; ');

function send(res, status, body, type = 'text/plain; charset=utf-8') {
  res.writeHead(status, {
    'Content-Type': type, 'Content-Security-Policy': CSP,
    'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-cache',
  });
  res.end(body);
}

function resolveFile(pathname) {
  const lib = pathname.match(/^\/lib\/([^/]+)\/(.+)$/);
  if (lib && !LIBS.includes(lib[1])) return null;
  const base = lib ? path.join(ROOT, 'node_modules', lib[1]) : path.join(ROOT, 'public');
  const file = path.resolve(base, lib ? lib[2] : '.' + (pathname === '/' ? '/index.html' : pathname));
  return file.startsWith(base + path.sep) ? file : null;
}

async function convertDoc(req, res) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_DOC) return send(res, 413, 'File is larger than 50 MB.');
    chunks.push(chunk);
  }
  try {
    const doc = await new WordExtractor().extract(Buffer.concat(chunks));
    send(res, 200, doc.getBody());
  } catch {
    send(res, 422, 'This .doc file could not be read. Save it as .docx in Word and try again.');
  }
}

const server = http.createServer(async (req, res) => {
  try {
    const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    if (req.method === 'POST' && pathname === '/api/doc') return await convertDoc(req, res);
    if (req.method === 'POST' && pathname === '/api/preview') return await preview(req, res);
    if (req.method === 'POST' && pathname === '/api/transcribe') return await transcribe(req, res);
    if (req.method !== 'GET') return send(res, 405, 'Method not allowed');
    const file = resolveFile(pathname);
    if (!file) return send(res, 404, 'Not found');
    send(res, 200, await readFile(file), MIME[path.extname(file)] || 'application/octet-stream');
  } catch {
    if (!res.headersSent) send(res, 404, 'Not found');
  }
});

const url = `http://localhost:${PORT}`;
const openBrowser = () => process.argv.includes('--open') && process.platform === 'win32' && exec(`start "" "${url}"`);
server.on('error', (err) => {
  if (err.code !== 'EADDRINUSE') throw err;
  console.log(`Port ${PORT} is already in use. If AloudScribe is already running, open ${url}`);
  openBrowser();
  process.exitCode = 1;
});
server.listen(PORT, 'localhost', () => {
  console.log(`AloudScribe is running at ${url}  (Ctrl+C to stop)`);
  openBrowser();
});
