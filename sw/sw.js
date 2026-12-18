/*
  Service worker for the installable offline app (I7). The build fills in PRECACHE (every
  public file of this version) and VERSION. Only those files are ever cached: the page,
  its scripts and styles, fonts and the bundled photos. Boards, notes and your photos live
  in IndexedDB, never here, and downloads made on the device are blob: URLs this worker
  never sees, so no private file can end up in the cache.
*/
const PRECACHE = self.__PRECACHE__
const VERSION = self.__VERSION__
const CACHE = 'vision-2027-' + VERSION
const PATHS = new Set(PRECACHE)

/*
  Safer updates (RI08): a new version waits instead of taking over an open page. The page
  shows "A new version is ready" and asks this worker to take over only when the person
  chooses, after their unsaved work has been written.
*/
self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(PRECACHE.map(url => new Request(url, {cache: 'reload'})))))
})

self.addEventListener('message', event => {
  if (event.data === 'skip-waiting') self.skipWaiting()
})

self.addEventListener('activate', event => {
  event.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(key => key.startsWith('vision-2027-') && key !== CACHE).map(key => caches.delete(key))))
    .then(() => self.clients.claim()))
})

self.addEventListener('fetch', event => {
  const request = event.request
  if (request.method !== 'GET') return
  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return
  // Pages: the network first, so an update shows at once; the saved copy when offline.
  if (request.mode === 'navigate') {
    event.respondWith(fetch(request).catch(() => caches.match('/index.html', { cacheName: CACHE })))
    return
  }
  // Files of this version: from the cache, which install filled. Anything else passes through.
  if (PATHS.has(url.pathname)) event.respondWith(caches.match(url.pathname, { cacheName: CACHE }).then(hit => hit ?? fetch(request)))
})
