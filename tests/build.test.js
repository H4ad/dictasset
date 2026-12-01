import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { buildDictionaries } from '../src/build/index.js'

function hash(data) {
  return createHash('sha256').update(data).digest('hex')
}

async function release(t) {
  const root = await mkdtemp(join(tmpdir(), 'dictasset-test-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  await mkdir(join(root, 'nested'))

  return root
}

test('seeds a first release, skips small and ambiguous URL families', async t => {
  const outDir = await release(t)

  for (const name of [
    'entry-abcdefgh.js',
    'entry-menu-abcdefgh.js',
    'style.1234abcd.css',
  ]) {
    await writeFile(join(outDir, 'nested', name), 'a'.repeat(8192))
  }
  await writeFile(join(outDir, 'small-abcdefgh.js'), 'a')

  const result = await buildDictionaries({ outDir })
  assert.equal(result.version, 1)
  assert.equal(
    result.assets.find(a => a.family === 'nested/entry.js').registration,
    undefined,
  )
  assert.equal(result.assets.find(a => a.family === 'small.js').registration, undefined)
  assert.deepEqual(
    result.assets.find(a => a.family === 'nested/style.css').registration,
    {
      match: 'nested/style.*.css',
      destination: 'style',
    },
  )
  assert.deepEqual(JSON.parse(await readFile(join(outDir, 'dictasset.json'))), result)
})

test('builds verified dcz/dcb against previous raw bytes once, respecting the old advertisement', async t => {
  const old = await release(t)
  const outDir = await release(t)
  const content = Array.from({ length: 1600 }, (_, i) => hash(String(i))).join('\n')
  const oldPath = 'nested/entry-abcdefgh.js'
  const path = 'nested/entry-ABCDEFGH.js'

  await writeFile(join(old, oldPath), content)
  await writeFile(join(outDir, path), content + 'new')
  await buildDictionaries({ outDir: old })

  const options = { outDir, previous: [old, old] }
  const result = await buildDictionaries(options)
  const variants = result.assets[0].variants
  assert.deepEqual(variants.map(v => v.encoding).sort(), ['dcb', 'dcz'])

  for (const variant of variants) {
    assert.equal(variant.dictionary, hash(content))
    const bytes = await readFile(join(outDir, variant.path))
    assert.equal(bytes.length, variant.size)
    const digestOffset = variant.encoding === 'dcb' ? 4 : 8
    const digest = bytes.subarray(digestOffset, digestOffset + 32)
    assert.equal(digest.toString('hex'), hash(content))
  }

  assert.deepEqual(await buildDictionaries(options), result)

  const changed = await buildDictionaries({ outDir })
  assert.equal(changed.assets[0].variants.length, 0)
  for (const variant of variants) {
    await assert.rejects(readFile(join(outDir, variant.path)), { code: 'ENOENT' })
  }
})

test('uses legacy directories and skips a former family whose old URL pattern cannot match the new URL', async t => {
  const old = await release(t)
  const outDir = await release(t)
  const before = 'legacy-a.mjs'
  const after = 'modern-b.mjs'
  await writeFile(join(old, before), 'a'.repeat(8192))
  await writeFile(join(outDir, after), 'a'.repeat(8191) + 'b')

  const identify = path => {
    if (!path.endsWith('.mjs')) {
      return null
    }

    return {
      family: 'app',
      match: path.split('-')[0] + '-*.mjs',
      destination: 'script',
    }
  }

  const result = await buildDictionaries({ outDir, previous: [old], identify })
  assert.deepEqual(result.assets[0].variants, [])
  assert.deepEqual(result.assets[0].registration, {
    match: 'modern-*.mjs',
    destination: 'script',
  })
})

test('rejects changed or unsafe historical artifacts before publishing', async t => {
  const old = await release(t)
  const outDir = await release(t)
  const file = 'entry-abcdefgh.js'
  await writeFile(join(old, file), 'a'.repeat(8192))
  await buildDictionaries({ outDir: old })

  await writeFile(join(old, file), 'b'.repeat(8192))
  await assert.rejects(buildDictionaries({ outDir, previous: [old] }), /digest|SHA-256/i)

  const manifest = JSON.parse(await readFile(join(old, 'dictasset.json')))
  manifest.assets[0].path = '../outside'
  await writeFile(join(old, 'dictasset.json'), JSON.stringify(manifest))
  await assert.rejects(buildDictionaries({ outDir, previous: [old] }), /path/i)
  await assert.rejects(readFile(join(outDir, 'dictasset.json')), { code: 'ENOENT' })
})

test('minimum savings is evaluated against a shipped Brotli sidecar', async t => {
  const old = await release(t)
  const outDir = await release(t)
  const content = 'x'.repeat(8192)
  await writeFile(join(old, 'entry-abcdefgh.js'), content)
  await writeFile(join(outDir, 'entry-ABCDEFGH.js'), content + 'more')
  await writeFile(join(outDir, 'entry-ABCDEFGH.js.br'), Buffer.alloc(1))

  const { assets } = await buildDictionaries({ outDir, previous: [old] })
  assert.deepEqual(assets[0].variants, [])
})

test('blocks concurrent writers to one output and permits retry after failure', async t => {
  const outDir = await release(t)
  await writeFile(join(outDir, 'entry-abcdefgh.js'), 'hello')

  const ready = Promise.withResolvers()
  const releaseBuild = Promise.withResolvers()
  const first = buildDictionaries({
    outDir,
    async identify() {
      ready.resolve()
      await releaseBuild.promise
      throw new Error('interrupted build')
    },
  })

  await ready.promise
  try {
    await assert.rejects(buildDictionaries({ outDir }), /already running/)
  } finally {
    releaseBuild.resolve()
  }

  await assert.rejects(first, /interrupted build/)
  assert.equal((await buildDictionaries({ outDir })).assets.length, 1)
})

test('a target below the registration threshold can use a large previous seed', async t => {
  const old = await release(t)
  const outDir = await release(t)
  const content = Array.from({ length: 160 }, (_, i) => hash(String(i))).join('\n')
  await writeFile(join(old, 'entry-abcdefgh.js'), content)
  await writeFile(join(outDir, 'entry-ABCDEFGH.js'), content.slice(0, 7000))

  const {
    assets: [entry],
  } = await buildDictionaries({ outDir, previous: [old], encodings: ['dcz'] })
  assert.equal(entry.registration, undefined)
  assert.equal(entry.variants.length, 1)
  assert.equal(entry.variants[0].encoding, 'dcz')
})

test('CLI generates a seed manifest without history or encoder processes', async t => {
  const outDir = await release(t)
  await writeFile(join(outDir, 'entry-abcdefgh.js'), 'hello')

  const cli = new URL('../src/cli.js', import.meta.url)
  const run = promisify(execFile)
  await run(
    process.execPath,
    [fileURLToPath(cli), 'build', '--out', outDir, '--min-size', '1'],
    {
      env: { PATH: '' },
    },
  )

  assert.equal(
    JSON.parse(await readFile(join(outDir, 'dictasset.json'))).assets[0].registration
      .match,
    'entry-*.js',
  )
})

test('reports skip reasons, ordinary wire comparisons and total artifact bytes', async t => {
  const previous = await release(t)
  const outDir = await release(t)
  const bytes = Array.from({ length: 160 }, (_, i) => hash(String(i))).join('\n')

  for (const stem of ['eligible', 'ineffective', 'same']) {
    await writeFile(join(previous, stem + '-abcdefgh.js'), bytes)
    await writeFile(
      join(outDir, stem + '-ABCDEFGH.js'),
      stem === 'same' ? bytes : bytes + '!',
    )
  }
  await writeFile(join(outDir, 'ineffective-ABCDEFGH.js.br'), '!')
  await writeFile(join(outDir, 'vendor-abcdefgh.js'), bytes)
  await writeFile(join(outDir, 'vendor-more-abcdefgh.js'), bytes)
  await writeFile(join(outDir, 'small-abcdefgh.js'), 'x')
  await writeFile(join(outDir, 'custom.abcdefghi.js'), 'x')

  let report
  const opts = { outDir, previous: [previous], encodings: ['dcz'] }
  const manifest = await buildDictionaries({
    ...opts,
    onReport(value) {
      report = value
    },
  })

  assert.deepEqual(report.registrationSkips, [
    { path: 'custom.abcdefghi.js', reason: 'unrecognized-name' },
    { path: 'small-abcdefgh.js', reason: 'too-small' },
    { path: 'vendor-abcdefgh.js', reason: 'ambiguous-pattern' },
  ])
  assert.ok(
    report.pairingSkips.some(
      row => row.reason === 'identical' && row.dictionary === hash(bytes),
    ),
  )
  assert.ok(report.pairingSkips.some(row => row.reason === 'no-matching-seed'))

  const [written, skipped] = report.variants
  assert.equal(written.status, 'written')
  assert.equal(
    written.wireBytes,
    manifest.assets.find(a => a.path === written.path).variants[0].size,
  )
  assert.equal(written.savingsBytes, written.baselineBytes - written.wireBytes)

  assert.equal(skipped.status, 'insufficient-savings')
  assert.equal(skipped.baselineBytes, 1)

  assert.equal(report.variantBytes, written.wireBytes)
  assert.equal(
    report.manifestBytes,
    (await readFile(join(outDir, 'dictasset.json'))).length,
  )
  assert.equal(report.totalBytes, report.variantBytes + report.manifestBytes)
  assert.deepEqual(await buildDictionaries(opts), manifest)
})

test('CLI writes opt-in diagnostics for a positional build directory', async t => {
  const outDir = await release(t)
  const reportDir = await release(t)
  const reportFile = join(reportDir, 'report.json')
  await writeFile(join(outDir, 'entry-abcdefgh.js'), 'test')

  await promisify(execFile)(process.execPath, [
    fileURLToPath(new URL('../src/cli.js', import.meta.url)),
    'build',
    outDir,
    '--report',
    reportFile,
  ])

  const report = JSON.parse(await readFile(reportFile))
  assert.equal(report.registrationSkips[0].reason, 'too-small')
  assert.equal(report.variantBytes, 0)
})

test('CLI requires exactly one build directory', async t => {
  const first = await release(t)
  const second = await release(t)
  const cli = fileURLToPath(new URL('../src/cli.js', import.meta.url))
  const run = promisify(execFile)

  for (const args of [
    [],
    [first, second],
    [first, '--out', second],
    ['--out', first, '--out', second],
    [`--out=${first}`, `--out=${second}`],
  ]) {
    await assert.rejects(run(process.execPath, [cli, 'build', ...args]), { code: 1 })
  }

  for (const dir of [first, second]) {
    await assert.rejects(readFile(join(dir, 'dictasset.json')), { code: 'ENOENT' })
  }
})
