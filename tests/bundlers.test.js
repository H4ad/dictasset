import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const run = promisify(execFile)
const helper = fileURLToPath(new URL('./helpers/bundle.js', import.meta.url))
const payload = Array.from({ length: 220 }, (_, i) =>
  createHash('sha256').update(String(i)).digest('hex'),
).join('')

for (const tool of [
  'vite',
  'rollup',
  'rolldown',
  'webpack',
  'rspack',
  'rsbuild',
  'esbuild',
  'bun',
  'farm',
]) {
  test(tool + ' emits a registered release and usable upgrade sidecars', async t => {
    const root = await mkdtemp(join(dirname(helper), '.build-'))
    t.after(() => rm(root, { recursive: true, force: true }))

    const entry = join(root, 'entry.js')
    const previous = []
    let old

    for (const release of ['11111111', '22222222']) {
      const filename = 'app-' + release + '.js'
      const out = join(root, release)
      await writeFile(entry, 'globalThis.appData = "' + payload + release + '"')
      await run(
        tool === 'bun' ? 'bun' : process.execPath,
        [helper, JSON.stringify([tool, entry, out, filename, previous])],
        { timeout: 90000 },
      )

      const manifest = JSON.parse(await readFile(join(out, 'dictasset.json'), 'utf8'))
      const asset = manifest.assets.find(a => a.path === filename)
      assert.ok(asset, JSON.stringify(manifest))
      assert.equal(
        asset.sha256,
        createHash('sha256')
          .update(await readFile(join(out, filename)))
          .digest('hex'),
      )
      assert.deepEqual(asset.registration, { match: 'app-*.js', destination: 'script' })

      if (old) {
        assert.deepEqual(asset.variants.map(v => v.encoding).sort(), ['dcb', 'dcz'])
        for (const variant of asset.variants) {
          assert.equal(variant.dictionary, old.sha256)
          assert.equal((await readFile(join(out, variant.path))).length, variant.size)
        }
      }

      old = asset
      previous.push(out)
    }
  })
}
