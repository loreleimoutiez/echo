import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';

const routes = new Map([
  ['/', ['./index.html', 'text/html; charset=utf-8']],
  ['/index.html', ['./index.html', 'text/html; charset=utf-8']],
  ['/fr', ['./fr.html', 'text/html; charset=utf-8']],
  ['/fr.html', ['./fr.html', 'text/html; charset=utf-8']],
  ['/guide.html', ['./guide.html', 'text/html; charset=utf-8']],
  ['/guide-fr.html', ['./guide-fr.html', 'text/html; charset=utf-8']],
  ['/style.css', ['./style.css', 'text/css; charset=utf-8']],
  ['/site.js', ['./site.js', 'text/javascript; charset=utf-8']],
  ['/echo.svg', ['./echo.svg', 'image/svg+xml']],
]);

const port = Number(process.env.ECHO_SITE_PORT || 4173);
const host = '127.0.0.1';

createServer(async (request, response) => {
  const route = routes.get(request.url.split('?')[0]);
  if (!route || !['GET', 'HEAD'].includes(request.method)) {
    response.writeHead(route ? 405 : 404).end();
    return;
  }
  try {
    const [file, type] = route;
    const body = await readFile(new URL(file, import.meta.url));
    const headers = { 'Content-Type': type, 'X-Content-Type-Options': 'nosniff' };
    response.writeHead(200, { ...headers, 'Content-Length': body.length })
      .end(request.method === 'HEAD' ? undefined : body);
  } catch {
    response.writeHead(500).end();
  }
}).listen(port, host, () => console.log(`Echo landing page at http://${host}:${port}`));
