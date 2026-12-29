// POST /api/transcribe: saves the upload to a temporary file, runs the Python worker on it,
// and streams its JSON lines back. The file is deleted as soon as the work ends.
import path from 'node:path';
import os from 'node:os';
import { createReadStream, createWriteStream, existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'transcriber');
const PYTHON = path.join(DIR, '.venv', 'Scripts', 'python.exe');
const MODELS = new Set(['base.en', 'small.en', 'large-v3-turbo']);
let busy = false;

// POST /api/preview: returns an H.264 copy of a video the browser cannot show.
export async function preview(req, res) {
  if (req.headers['x-reader'] !== '1' || !existsSync(PYTHON)) { res.writeHead(403, { Connection: 'close' }); return res.end(); }
  let folder, child;
  res.on('close', () => child?.kill());
  try {
    folder = await mkdtemp(path.join(os.tmpdir(), 'reader-'));
    const source = path.join(folder, 'media'), target = path.join(folder, 'preview.mp4');
    await pipeline(req, createWriteStream(source));
    if (res.destroyed) return;
    child = spawn(PYTHON, [path.join(DIR, 'preview.py'), source, target], { stdio: ['ignore', 'ignore', 'inherit'], windowsHide: true });
    const code = await new Promise((resolve) => { child.on('close', resolve); child.on('error', () => resolve(1)); });
    if (code !== 0) throw new Error('conversion failed');
    res.writeHead(200, { 'Content-Type': 'video/mp4', 'Cache-Control': 'no-store' });
    await pipeline(createReadStream(target), res);
  } catch (error) {
    console.error('Preview failed:', error.message);
    if (!res.headersSent && !res.destroyed) res.writeHead(500);
    res.end();
  } finally {
    if (folder) await rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
  }
}

export async function transcribe(req, res) {
  const fail = (status, text) => {
    res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', Connection: 'close' });
    res.end(text);
  };
  // Other websites cannot add this header, so they cannot start work here.
  if (req.headers['x-reader'] !== '1') return fail(403, 'Not allowed');
  if (!existsSync(PYTHON)) return fail(503, 'Transcription is not set up yet. Run transcriber\\setup.cmd once.');
  if (busy) return fail(409, 'Another recording is being transcribed. Wait for it to finish or cancel it.');
  const query = new URL(req.url, 'http://localhost').searchParams;
  const model = MODELS.has(query.get('model')) ? query.get('model') : 'small.en';
  busy = true;
  let folder, child;
  res.on('close', () => child?.kill());
  try {
    folder = await mkdtemp(path.join(os.tmpdir(), 'reader-'));
    const media = path.join(folder, 'media');
    await pipeline(req, createWriteStream(media));
    if (res.destroyed) return;
    res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store' });
    const words = (query.get('words') || '').slice(0, 500);
    child = spawn(PYTHON, [path.join(DIR, 'worker.py'), media, model, words, query.get('fillers') === '1' ? '1' : '0'],
      { stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true });
    child.stdout.pipe(res, { end: false });
    await new Promise((resolve) => { child.on('close', resolve); child.on('error', resolve); });
    res.end();
  } catch (error) {
    console.error('Transcription failed:', error.message);
    if (!res.headersSent && !res.destroyed) fail(500, 'The file could not be processed.');
    else res.end();
  } finally {
    busy = false;
    if (folder) await rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
  }
}
