import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const run = promisify(execFile)
const parcelBuild = fileURLToPath(new URL('./helpers/parcel.js', import.meta.url))
const payload = Array.from({ length: 320 }, (_, n) =>
  createHash('sha256').update(String(n)).digest('hex'),
).join('')

async function release(project, version, previous) {
  const outDir = join(project, 'dist')
  await mkdir(join(project, 'node_modules'), { recursive: true })
  await symlink(root, join(project, 'node_modules/dictasset'), 'dir')

  await writeFile(
    join(project, 'package.json'),
    JSON.stringify({ name: 'fixture-app', private: true }),
  )
  await writeFile(
    join(project, '.parcelrc'),
    JSON.stringify({
      extends: '@parcel/config-default',
      reporters: ['./dictionary-reporter.mjs'],
    }),
  )

  const options = JSON.stringify({ previous })
  await writeFile(
    join(project, 'dictionary-reporter.mjs'),
    `import reporter from 'dictasset/parcel'; export default reporter(${options})`,
  )

  await writeFile(
    join(project, 'index.html'),
    '<script type="module" src="./editor.js"></script>',
  )
  await writeFile(
    join(project, 'editor.js'),
    'globalThis.data=' + JSON.stringify({ payload, version }),
  )

  await run(process.execPath, [parcelBuild, project], { timeout: 60000 })
  const manifest = JSON.parse(await readFile(join(outDir, 'dictasset.json'), 'utf8'))
  const asset = manifest.assets.find(entry => entry.path.endsWith('.js'))
  assert.ok(asset?.registration, JSON.stringify(manifest))
  assert.equal(
    asset.sha256,
    createHash('sha256')
      .update(await readFile(join(outDir, asset.path)))
      .digest('hex'),
  )

  return { outDir, asset }
}

test('Parcel reporter builds registered and verified variants for actual content-hashed bundles', async t => {
  const fixture = await mkdtemp(join(dirname(fileURLToPath(import.meta.url)), '.parcel-'))
  t.after(() => rm(fixture, { recursive: true, force: true }))

  const old = await release(join(fixture, 'first', 'app'), 1, [])
  const current = await release(join(fixture, 'second', 'app'), 2, [old.outDir])

  assert.notEqual(current.asset.path, old.asset.path)
  assert.deepEqual(old.asset.variants, [])
  assert.equal(old.asset.family, current.asset.family)
  assert.deepEqual(current.asset.variants.map(v => v.encoding).sort(), ['dcb', 'dcz'])

  for (const variant of current.asset.variants) {
    assert.equal(variant.dictionary, old.asset.sha256)
    assert.equal(
      (await readFile(join(current.outDir, variant.path))).length,
      variant.size,
    )
  }

  const missing = join(fixture, 'missing-release')
  await assert.rejects(
    () => release(join(fixture, 'broken', 'app'), 3, [missing]),
    error => error.code === 1 && error.stderr.includes('missing-release'),
  )
})
