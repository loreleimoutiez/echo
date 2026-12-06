const offlinePage = `<!doctype html>
<html lang="fr">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Echo Remote</title>
<style>
  :root { color-scheme: dark; font: 1rem/1.5 system-ui; background: #17141e; color: #f5eef9; }
  body { min-height: 100dvh; margin: 0; display: grid; place-items: center; padding: 1.25rem; box-sizing: border-box; }
  main { max-width: 24rem; padding: 1.35rem; background: #211a2a; border: 1px solid #6d607b; border-radius: 1rem; }
  h1 { margin: 0; font-size: 1.25rem; }
  p { color: #d3c4df; }
  a { color: #e6ccff; }
</style>
<main>
<h1>Echo Remote</h1>
<p>L’ordinateur est inaccessible. Vérifie que le réseau privé est connecté et qu’Echo Remote tourne sur l’ordinateur.</p>
<a href="/">Réessayer</a>
<p lang="en">The computer is unreachable. Check the private network and make sure Echo Remote is running on the computer.</p>
</main>
</html>`;

self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET' || request.mode !== 'navigate'
    || new URL(request.url).pathname !== '/') return;
  event.respondWith((async () => {
    try {
      const response = await fetch(request);
      if (response.status < 500) return response;
    } catch { /* The phone may have lost its private connection. */ }
    return new Response(offlinePage, {
      status: 503,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'",
      },
    });
  })());
});
