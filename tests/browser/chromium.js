import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { gzipSync } from 'node:zlib'
import { buildDictionaries } from 'dictasset'
import { createNodeHandler } from 'dictasset/node'
import { chromium } from 'playwright'

const base = '/ui/'
const assets = 'assets/'
const fixtureText = Array.from({ length: 512 }, (_, i) =>
  createHash('sha256').update(String(i)).digest('hex'),
).join('')
const cacheControl = 'public, max-age=3600, immutable'

async function makeRelease(directory, version, previous, encoding) {
  const source = `globalThis.loaded = ${JSON.stringify({ version, fixtureText })};\n`
  const filename =
    assets +
    'editor-' +
    createHash('sha256').update(source).digest('hex').slice(0, 8) +
    '.js'

  await mkdir(join(directory, assets), { recursive: true })
  await writeFile(join(directory, filename), source)
  await writeFile(join(directory, filename + '.gz'), gzipSync(source))
  await buildDictionaries({ outDir: directory, previous, encodings: [encoding] })

  return {
    handler: await createNodeHandler({
      root: directory,
      publicBase: base,
      headers: { 'cache-control': cacheControl },
    }),
    filename,
    hash: ':' + createHash('sha256').update(source).digest('base64') + ':',
  }
}

async function profile(directory) {
  return chromium.launchPersistentContext(directory, {
    executablePath: process.env.CHROMIUM_EXECUTABLE,
  })
}

async function navigate(context, origin, version) {
  const page = context.pages()[0]
  await page.goto(origin + base, { waitUntil: 'load' })
  assert.deepEqual(await page.evaluate(() => globalThis.loaded), { version, fixtureText })

  return page
}

async function waitForDictionary(page, readHash, expectedHash) {
  // Registration is asynchronous. Probe the same URL pattern through real script
  // requests until Chromium offers the seed, without supplying request headers.
  const deadline = Date.now() + 10_000

  while (Date.now() < deadline) {
    await page.evaluate(async () => {
      const probe = document.createElement('script')
      probe.src = 'assets/editor-probe.js'
      await new Promise((resolve, reject) => {
        probe.onload = resolve
        probe.onerror = () => reject(new Error('Script dictionary probe failed'))
        document.head.append(probe)
      })
      probe.remove()
    })

    if (readHash() === expectedHash) {
      return
    }

    await delay(50)
  }

  assert.equal(
    readHash(),
    expectedHash,
    'Chromium must advertise the first release as a shared dictionary',
  )
}

async function verifyUpgrade(directory, encoding) {
  const firstDir = join(directory, 'first')
  const first = await makeRelease(firstDir, 'first', [], encoding)
  const second = await makeRelease(
    join(directory, 'second'),
    'second',
    [firstDir],
    encoding,
  )

  let active = first
  let probeHash
  const transfers = []

  const server = createServer((req, res) => {
    if (req.url === base) {
      res.writeHead(200, { 'content-type': 'text/html', 'cache-control': 'no-store' })
      res.end(`<!DOCTYPE html><script src="${base}${active.filename}"></script>`)
      return
    }

    if (req.url === base + assets + 'editor-probe.js') {
      probeHash = req.headers['available-dictionary']
      res.writeHead(200, {
        'content-type': 'text/javascript',
        'cache-control': 'no-store',
      })
      res.end('')
      return
    }

    if (req.url === base + active.filename) {
      res.once('finish', () =>
        transfers.push({
          path: req.url,
          hash: req.headers['available-dictionary'],
          contentEncoding: res.getHeader('content-encoding'),
          registration: res.getHeader('use-as-dictionary'),
          length: Number(res.getHeader('content-length')),
        }),
      )
    }

    void active.handler(req, res)
  })

  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port

  try {
    const returning = await profile(join(directory, 'returning'))
    try {
      const page = await navigate(returning, origin, 'first')
      assert.equal(
        transfers[0].registration,
        'match="/ui/assets/editor-*.js", match-dest=("script")',
      )
      await waitForDictionary(page, () => probeHash, first.hash)

      active = second
      await navigate(returning, origin, 'second')
    } finally {
      await returning.close()
    }

    const fresh = await profile(join(directory, 'fresh'))
    try {
      await navigate(fresh, origin, 'second')
    } finally {
      await fresh.close()
    }

    const [seed, upgrade, cold] = transfers
    assert.equal(transfers.length, 3)
    assert.equal(seed.hash, undefined)
    assert.equal(seed.contentEncoding, 'gzip')

    assert.equal(upgrade.path, base + second.filename)
    assert.equal(upgrade.hash, first.hash)
    assert.equal(upgrade.contentEncoding, encoding)

    assert.equal(cold.path, upgrade.path)
    assert.equal(cold.hash, undefined)
    assert.equal(cold.contentEncoding, 'gzip')
    assert.ok(upgrade.length < cold.length)

    console.log(
      `Chromium executed release B using ${encoding} (${upgrade.length} bytes), fresh profile used gzip (${cold.length} bytes)`,
    )
  } finally {
    await new Promise(resolve => server.close(resolve))
  }
}

const root = await mkdtemp(join(tmpdir(), 'dictasset-chromium-'))

try {
  for (const encoding of ['dcb', 'dcz']) {
    await verifyUpgrade(join(root, encoding), encoding)
  }
} finally {
  await rm(root, { recursive: true, force: true })
}
