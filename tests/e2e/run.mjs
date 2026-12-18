// Runs every browser suite against the built app. Reuses a server already listening on
// 127.0.0.1:4278, otherwise starts one for the run and stops only that one afterwards.
import {spawn} from 'node:child_process'
import {fileURLToPath} from 'node:url'

const root = fileURLToPath(new URL('../../', import.meta.url))
const suites = ['tests/e2e/journey.mjs', 'tests/e2e/storage.mjs', 'tests/e2e/features.mjs', 'tests/e2e/weekly.mjs', 'tests/e2e/display.mjs', 'tests/e2e/export.mjs', 'tests/e2e/lock.mjs', 'tests/e2e/offline.mjs', 'tests/e2e/wave4.mjs', 'tests/e2e/wave5.mjs', 'tests/e2e/wave6.mjs', 'tests/e2e/visual.mjs']

const up = () => fetch('http://127.0.0.1:4278/', {method: 'HEAD'}).then(r => r.ok, () => false)
/** Runs one suite, showing its output and keeping the end of it for a CI error message. */
const run = (file) => new Promise(resolve => {
  let tail = ''
  const keep = (chunk, out) => { out.write(chunk); tail = (tail + chunk).slice(-6000) }
  const child = spawn(process.execPath, [file], {cwd: root, stdio: ['ignore', 'pipe', 'pipe']})
  child.stdout.on('data', c => keep(c, process.stdout))
  child.stderr.on('data', c => keep(c, process.stderr))
  child.on('exit', code => {
    // On GitHub Actions a failure becomes an annotation, readable on the run's summary page.
    if (code && process.env.GITHUB_ACTIONS) {
      const text = tail.split('\n').slice(-40).join('\n').replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A')
      console.log(`::error title=${file} failed::${text}`)
    }
    resolve(code ?? 1)
  })
})

let server
if (!(await up())) {
  server = spawn(process.execPath, ['server.mjs'], {cwd: root, stdio: ['ignore', 'ignore', 'inherit']})
  for (let i = 0; i < 50 && !(await up()); i++) await new Promise(r => setTimeout(r, 100))
  if (!(await up())) { server.kill(); console.error('The server did not start. Run "npm run build" first.'); process.exit(1) }
}
let failed = 0
try {
  for (const suite of suites) {
    console.log(`\n— ${suite}`)
    if (await run(suite)) failed++
  }
} finally { server?.kill() }
console.log(failed ? `\n${failed} browser suite(s) failed` : '\nAll browser suites passed')
process.exit(failed ? 1 : 0)
