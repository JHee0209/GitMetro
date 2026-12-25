// 로컬 개발 서버: 정적 파일 + api/ 폴더의 Vercel Functions(fetch 형식)를 함께 실행한다.
// 실행: npm run dev  (같은 폴더의 .env.local 값을 읽는다)
import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const envFile = path.join(ROOT, '.env.local');
if (existsSync(envFile)) {
  for (const line of readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}
const PORT = Number(process.env.PORT || 3000);
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.md': 'text/markdown; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json' };
const vercel = JSON.parse(readFileSync(path.join(ROOT, 'vercel.json'), 'utf8'));
const staticHeaders = Object.fromEntries((vercel.headers || []).filter((r) => r.source === '/(.*)').flatMap((r) => r.headers.map((h) => [h.key, h.value])));
const BLOCKED = /^\/(server|node_modules|tests|tools)(\/|$)|^\/(package(-lock)?\.json|\.env.*)$/;

async function toRequest(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) if (v !== undefined) headers.set(k, Array.isArray(v) ? v.join(', ') : v);
  const body = ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(chunks);
  return new Request(`http://${req.headers.host}${req.url}`, { method: req.method, headers, body });
}

async function send(res, response) {
  const setCookies = response.headers.getSetCookie ? response.headers.getSetCookie() : [];
  const headers = {};
  response.headers.forEach((v, k) => { if (k !== 'set-cookie') headers[k] = v; });
  if (setCookies.length) headers['set-cookie'] = setCookies;
  res.writeHead(response.status, headers);
  res.end(response.body ? Buffer.from(await response.arrayBuffer()) : undefined);
}

http.createServer(async (req, res) => {
  try {
    const pathname = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (pathname.startsWith('/api/')) {
      let file = path.join(ROOT, pathname.replace(/\/+$/, '') + '.js');
      // Vercel의 동적 경로처럼: 같은 이름의 파일이 없으면 그 폴더의 [kind].js
      const dynamic = path.join(path.dirname(file), '[kind].js');
      if (!existsSync(file) && existsSync(dynamic)) file = dynamic;
      if (!file.startsWith(path.join(ROOT, 'api') + path.sep) || path.basename(file).startsWith('_') || !existsSync(file)) {
        res.writeHead(404, { 'content-type': 'text/plain' }); return res.end('Not Found');
      }
      const mod = await import(pathToFileURL(file).href);
      return send(res, await mod.default.fetch(await toRequest(req)));
    }
    if (BLOCKED.test(pathname)) { res.writeHead(404); return res.end('Not Found'); }
    let file = path.join(ROOT, pathname);
    if (!file.startsWith(ROOT)) { res.writeHead(403); return res.end(); }
    if (existsSync(file) && (await stat(file)).isDirectory()) file = path.join(file, 'index.html');
    if (!existsSync(file)) { res.writeHead(404); return res.end('Not Found'); }
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream', ...staticHeaders });
    res.end(await readFile(file));
  } catch (e) {
    console.error('dev-server error:', e?.message);
    res.writeHead(500); res.end('Internal Error');
  }
}).listen(PORT, () => console.log(`이슈 노선도 개발 서버: http://localhost:${PORT}`));
