import {createServer} from 'node:http'
import {readFile, readdir} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import {join, relative, sep} from 'node:path'

// Saved boards live in IndexedDB for this exact origin. Keep it fixed so data is never
// split between hosts, and redirect the localhost alias here instead of serving it.
// PORT is only for test runs that need a separate copy of the server.
const HOST = '127.0.0.1', PORT = Number(process.env.PORT) || 4278, ORIGIN = `${HOST}:${PORT}`
const root = fileURLToPath(new URL('./dist/', import.meta.url))
const types = {
  html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8',
  png: 'image/png', jpg: 'image/jpeg', woff2: 'font/woff2', webmanifest: 'application/manifest+json', json: 'application/json',
}
const headers = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
  // The microphone is for voice notes (RA09): this origin only, and only after Record is pressed.
  'Permissions-Policy': 'camera=(), microphone=(self), geolocation=()',
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; font-src 'self'; media-src 'self' blob:; connect-src 'self'; manifest-src 'self'; worker-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
}

/** Every servable file, as URL paths. Only files with a known type are exposed. */
async function scan() {
  const found = new Set()
  for (const entry of await readdir(root, {recursive: true, withFileTypes: true})) {
    if (!entry.isFile()) continue
    const path = relative(root, join(entry.parentPath, entry.name)).split(sep).join('/')
    if (types[path.split('.').pop()]) found.add('/' + path)
  }
  return found
}

function cacheFor(path) {
  if (path.startsWith('/assets/')) return 'public, max-age=31536000, immutable' // content-hashed names
  if (path === '/index.html') return 'no-store'
  // The service worker and its manifest are checked on every visit, so updates arrive.
  if (path === '/sw.js' || path === '/manifest.webmanifest') return 'no-cache'
  return 'public, max-age=86400'
}

let files = await scan().catch(() => {
  console.error('No dist folder found. Run "npm run build" first.')
  process.exit(1)
})

createServer(async (req, res) => {
  const host = req.headers.host ?? ''
  if (host === `localhost:${PORT}`) return res.writeHead(308, {Location: `http://${ORIGIN}${req.url}`}).end()
  if (host !== ORIGIN || !['GET', 'HEAD'].includes(req.method ?? '')) return res.writeHead(404).end()
  let path
  try { path = decodeURIComponent(new URL(req.url ?? '/', `http://${ORIGIN}`).pathname) } catch { return res.writeHead(400).end() }
  if (path === '/') path = '/index.html'
  // A fresh page load picks up files from a rebuild without restarting the server.
  if (path === '/index.html') files = await scan().catch(() => files)
  if (!files.has(path)) return res.writeHead(404).end()
  try {
    const data = await readFile(join(root, ...path.slice(1).split('/')))
    res.writeHead(200, {...headers, 'Content-Type': types[path.split('.').pop()], 'Cache-Control': cacheFor(path), 'Content-Length': data.length})
    res.end(req.method === 'HEAD' ? undefined : data)
  } catch { res.writeHead(404).end() }
}).listen(PORT, HOST, () => console.log(`http://${ORIGIN}`))
