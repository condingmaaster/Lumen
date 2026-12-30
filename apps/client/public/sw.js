// Lumen's service worker does one thing: it takes what the phone's share menu sends to the installed web app
// ("Teilen" → Lumen, see share_target in manifest.webmanifest), keeps it for a moment and opens Lumen, which
// then asks where it should go (src/lib/shareIn.ts). Nothing else is intercepted or cached.

self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()))

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url)
  if (e.request.method !== 'POST' || url.origin !== location.origin || !url.pathname.endsWith('/share')) return
  e.respondWith(
    (async () => {
      const form = await e.request.formData()
      // Only the newest share: anything left from one never picked up goes.
      await caches.delete('lumen-share')
      const cache = await caches.open('lumen-share')
      const files = []
      let i = 0
      for (const f of form.getAll('files')) {
        if (!(f instanceof File)) continue
        const key = `file-${i++}`
        await cache.put(key, new Response(f))
        files.push({ key, name: f.name || 'datei', type: f.type })
      }
      const text = ['title', 'text', 'url']
        .map((k) => form.get(k))
        .filter((v) => typeof v === 'string' && v.trim())
        .filter((v, n, all) => all.indexOf(v) === n)
        .join('\n')
      await cache.put('meta', new Response(JSON.stringify({ text, files })))
      return Response.redirect(new URL('./?share=1', self.registration.scope).href, 303)
    })(),
  )
})
