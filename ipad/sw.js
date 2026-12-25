// sw.js - guarda o site no aparelho: abre rápido e até sem internet. Cada versão tem o seu armário; a nova entra na próxima abertura.
const MARCA = 'bm64-2dfe16c6621e', LISTA = ["arte/fonte-bold.ttf", "arte/fonte-extrabold.ttf", "arte/icone-180.png", "arte/icone-192.png", "arte/icone-512.png", "css/estilo.css", "index.html", "jogo/mod.ips", "jogo/motor.bin", "jogo/versao.json", "js/app.js", "js/cofre.js", "js/controles.js", "js/motor.js", "js/rede.js", "js/som-worklet.js", "js/som.js", "js/tela.js", "js/wasi.js", "licencas.txt", "manifest.webmanifest"];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(MARCA).then((c) => c.addAll(LISTA.map((n) => new Request(n, { cache: 'reload' })))).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((k) => Promise.all(k.filter((n) => n.startsWith('bm64-') && n !== MARCA).map((n) => caches.delete(n)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  e.respondWith((async () => {
    const c = await caches.open(MARCA), k = u.pathname.endsWith('/') ? 'index.html' : u.origin + u.pathname;
    // a versão vem da internet quando dá, para um aparelho não ficar numa antiga sem saber
    return (await c.match(k)) || fetch(e.request);
  })());
});
