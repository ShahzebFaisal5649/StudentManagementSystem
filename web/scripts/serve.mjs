// Local server: the static app and the API, on an embedded PGlite database in .data/ (or DATABASE_URL if set).
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { connectPglite, getDb, migrate } from '../server/db.js';
import { nodeHandler } from '../server/app.js';

const root = fileURLToPath(new URL('../public/', import.meta.url));
const { headers } = JSON.parse(await readFile(new URL('../vercel.json', import.meta.url), 'utf8'));
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json', '.gltf': 'model/gltf+json', '.bin': 'application/octet-stream', '.hdr': 'application/octet-stream', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8' };
const port = Number(process.env.PORT) || 3000;
const db = process.env.DATABASE_URL ? await getDb() : await migrate(await connectPglite(process.env.DATA_DIR || fileURLToPath(new URL('../.data', import.meta.url))));

createServer(async (req, res) => {
  if (req.url.startsWith('/api/')) return nodeHandler(req, res, db);
  for (const { key, value } of headers[0].headers) res.setHeader(key, value);
  try {
    const path = decodeURIComponent(new URL(req.url, 'http://local').pathname);
    const file = normalize(join(root, path === '/' ? 'index.html' : path));
    if (!file.startsWith(root.endsWith(sep) ? root : root + sep)) throw new Error('outside');
    const data = await readFile(file);
    res.writeHead(200, { 'content-type': types[extname(file)] || 'application/octet-stream' });
    res.end(data);
  } catch {
    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end('Not found');
  }
}).listen(port, '127.0.0.1', () => console.log(`Registrar on http://localhost:${port}`));
