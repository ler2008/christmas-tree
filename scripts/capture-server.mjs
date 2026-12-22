/**
 * Local dataset-collection server.
 *
 * Serves the standalone capture page (tools/capture), the shared metric modules
 * (src/core) and the MediaPipe assets (public/mediapipe), and accepts the
 * finished dataset on POST /__capture so the JSON lands on disk without relying
 * on the browser's download permission.
 *
 * Usage: node scripts/capture-server.mjs [port]
 */
import http from 'node:http';
import { createReadStream, promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const CAPTURE_DIR = path.join(ROOT, 'captures');
const PORT = Number(process.argv[2] || process.env.CAPTURE_PORT || 4180);
const HOST = '127.0.0.1';
const MAX_BODY = 64 * 1024 * 1024;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.task': 'application/octet-stream',
  '.binarypb': 'application/octet-stream',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.mp3': 'audio/mpeg',
};

// Longest prefix wins; `strip` is removed before joining the remaining segment.
const MOUNTS = [
  { prefix: '/mediapipe/', base: path.join(ROOT, 'public', 'mediapipe') },
  { prefix: '/core/', base: path.join(ROOT, 'src', 'core') },
  { prefix: '/lib/', base: path.join(ROOT, 'web') },
  { prefix: '/', base: path.join(ROOT, 'tools', 'capture') },
];

function resolveStatic(urlPath) {
  const candidates = MOUNTS.filter((m) => urlPath.startsWith(m.prefix)).sort(
    (a, b) => b.prefix.length - a.prefix.length,
  );
  for (const mount of candidates) {
    let rest = urlPath.slice(mount.prefix.length);
    if (rest === '') rest = 'index.html';
    const target = path.resolve(mount.base, rest);
    // Only serve inside the mount; blocks ../ traversal.
    if (target !== mount.base && !target.startsWith(mount.base + path.sep)) continue;
    return { file: target, ext: path.extname(target).toLowerCase() };
  }
  return null;
}

async function serveStatic(req, res) {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const hit = resolveStatic(decodeURIComponent(url.pathname));
  if (!hit) {
    res.writeHead(404, { 'content-type': 'text/plain' }).end('not found');
    return;
  }
  let stat;
  try {
    stat = await fs.stat(hit.file);
  } catch {
    res.writeHead(404, { 'content-type': 'text/plain' }).end('missing ' + hit.file);
    return;
  }
  if (!stat.isFile()) {
    res.writeHead(403, { 'content-type': 'text/plain' }).end('not a file');
    return;
  }
  res.writeHead(200, {
    'content-type': MIME[hit.ext] || 'application/octet-stream',
    'content-length': stat.size,
    'cache-control': 'no-store',
  });
  createReadStream(hit.file).pipe(res);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(new Error('body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

const stamp = () => new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');

async function handleCapture(req, res) {
  try {
    const body = await readBody(req);
    const text = body.toString('utf8');
    const parsed = JSON.parse(text);
    if (parsed?.app !== 'noel-gesture-dataset') {
      res.writeHead(400, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'unexpected payload' }));
      return;
    }
    await fs.mkdir(CAPTURE_DIR, { recursive: true });
    const name = `noel-gesture-${stamp()}.json`;
    const target = path.join(CAPTURE_DIR, name);
    await fs.writeFile(target, text, 'utf8');
    const frames =
      (parsed.rounds || []).reduce((sum, r) => sum + (r.record?.samples?.length || 0), 0) +
      (parsed.free?.frames || 0) +
      (parsed.practice?.frames || 0) +
      (parsed.spread?.frames || 0) +
      (parsed.labeled?.frames || 0) +
      (parsed.aim?.samples?.length || 0);
    console.log(
      `SAVED ${name} bytes=${body.length} kind=${parsed.kind || 'calibration'} frames=${frames}` +
        (parsed.free?.markers ? ` markers=${parsed.free.markers.length}` : '') +
        (parsed.labeled?.phases
          ? ` phases=${parsed.labeled.phases.map((p) => `${p.label}:${p.frames}`).join(',')}`
          : ''),
    );
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: true, file: name, bytes: body.length, frames }));
  } catch (error) {
    console.error('capture failed:', error.message);
    res.writeHead(500, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: false, error: error.message }));
  }
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  if (req.method === 'POST' && url.pathname === '/__capture') {
    handleCapture(req, res);
    return;
  }
  if (url.pathname === '/__ping') {
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ ok: true }));
    return;
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { 'content-type': 'text/plain' }).end('method not allowed');
    return;
  }
  serveStatic(req, res);
});

server.listen(PORT, HOST, () => {
  console.log(`capture server: http://${HOST}:${PORT}/`);
  console.log(`captures land in: ${CAPTURE_DIR}`);
});
