// @ts-nocheck
/*
 * Makes the site "cross-origin isolated", which lets the speech model use
 * several CPU threads (it needs SharedArrayBuffer). GitHub Pages can't send
 * the two headers that turn isolation on, so this service worker adds them to
 * the site's own responses. Other sites' responses (the model files) pass
 * through untouched; they are fetched with CORS, which isolation allows.
 */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (new URL(request.url).origin !== self.location.origin) return;
  // A cache-only request for another origin's resource can't be served here.
  if (request.cache === 'only-if-cached' && request.mode !== 'same-origin') return;

  event.respondWith(
    fetch(request).then((response) => {
      // Opaque responses and redirects can't be rebuilt with new headers.
      if (response.status === 0 || response.type === 'opaqueredirect') return response;
      const headers = new Headers(response.headers);
      headers.set('Cross-Origin-Opener-Policy', 'same-origin');
      headers.set('Cross-Origin-Embedder-Policy', 'require-corp');
      headers.set('Cross-Origin-Resource-Policy', 'same-origin');
      return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
    }),
  );
});
