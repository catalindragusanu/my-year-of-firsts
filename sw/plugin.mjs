import {createHash} from 'node:crypto'
import {readdirSync, readFileSync} from 'node:fs'
import {join, relative, sep} from 'node:path'

/** Every file under `dir`, as paths relative to it with forward slashes. */
const filesIn = dir => readdirSync(dir, {withFileTypes: true, recursive: true})
  .filter(entry => entry.isFile())
  .map(entry => relative(dir, join(entry.parentPath, entry.name)).split(sep).join('/'))

/**
 * Writes sw.js (I7) with the exact files of this build to keep offline: index.html, the
 * hashed assets and the public folder. Its version changes whenever any of them does.
 * @returns {import('vite').Plugin}
 */
export function serviceWorker() {
  let publicDir = '', root = '.'
  return {
    name: 'vision-service-worker',
    apply: 'build',
    configResolved(config) { publicDir = config.publicDir; root = config.root },
    generateBundle(_, bundle) {
      const publicFiles = publicDir ? filesIn(publicDir).sort() : []
      const files = ['/index.html', ...Object.keys(bundle).filter(name => name !== 'index.html').map(name => '/' + name),
        ...publicFiles.map(name => '/' + name)].sort()
      const hash = createHash('sha256')
      for (const name of Object.keys(bundle).sort()) {
        const item = bundle[name]
        hash.update(name).update(item.type === 'chunk' ? item.code : item.source)
      }
      for (const name of publicFiles) hash.update(name).update(readFileSync(join(publicDir, name)))
      const list = JSON.stringify(files), version = JSON.stringify(hash.digest('hex').slice(0, 12))
      // Function replacers: a `$` in a file name must not be read as a pattern.
      const source = readFileSync(join(root, 'sw', 'sw.js'), 'utf8')
        .replace('self.__PRECACHE__', () => list)
        .replace('self.__VERSION__', () => version)
      this.emitFile({type: 'asset', fileName: 'sw.js', source})
    },
  }
}
