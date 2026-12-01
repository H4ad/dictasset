import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = await mkdtemp(join(tmpdir(), 'dictasset-consumer-'))
const root = new URL('../..', import.meta.url)

try {
  const pack = join(dir, 'pack')
  await mkdir(pack)
  execFileSync('pnpm', ['pack', '--pack-destination', pack], {
    cwd: root,
    stdio: 'inherit',
  })

  const [name] = await readdir(pack)
  const tarball = join(pack, name)
  await writeFile(
    join(dir, 'package.json'),
    JSON.stringify({
      private: true,
      type: 'module',
      dependencies: { dictasset: 'file:' + tarball },
    }),
  )
  execFileSync('pnpm', ['install', '--prefer-offline', '--ignore-scripts'], {
    cwd: dir,
    stdio: 'inherit',
  })

  const pkg = JSON.parse(
    await readFile(join(dir, 'node_modules/dictasset/package.json'), 'utf8'),
  )
  for (const target of Object.values(pkg.exports)) {
    await readFile(join(dir, 'node_modules/dictasset', target.types))
    await readFile(join(dir, 'node_modules/dictasset', target.import))
  }

  await mkdir(join(dir, 'dist'))
  await writeFile(join(dir, 'dist/app-12345678.js'), 'console.log(42)')
  execFileSync('pnpm', ['exec', 'dictasset', 'build', './dist', '--min-size', '1'], {
    cwd: dir,
    stdio: 'inherit',
  })

  await writeFile(
    join(dir, 'consumer.mjs'),
    `
    import assert from 'node:assert/strict'
    import { createFetchHandler } from 'dictasset/fetch'
    import vite from 'dictasset/vite'
    assert.equal(vite().name, 'dictasset')

    const handle = await createFetchHandler({ root: 'dist' })
    const asset = await handle(new Request('https://example.com/app-12345678.js'))
    assert.equal(await asset.text(), 'console.log(42)')
    assert.match(asset.headers.get('use-as-dictionary'), /app-/)
  `,
  )
  execFileSync(process.execPath, ['consumer.mjs'], { cwd: dir, stdio: 'inherit' })

  const manifest = JSON.parse(await readFile(join(dir, 'dist/dictasset.json'), 'utf8'))
  assert.equal(manifest.assets.length, 1)
} finally {
  await rm(dir, { recursive: true, force: true })
}
