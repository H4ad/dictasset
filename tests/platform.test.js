import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { Elysia } from 'elysia'
import { Module } from '@nestjs/common'
import { NestFactory } from '@nestjs/core'
import { ExpressAdapter } from '@nestjs/platform-express'
import { FastifyAdapter } from '@nestjs/platform-fastify'
import { buildDictionaries } from 'dictasset'
import { installNestAssets } from 'dictasset/nest'
import { elysiaHandler } from 'dictasset/elysia'

async function setup(t) {
  const root = await mkdtemp(join(tmpdir(), 'dictasset-platform-'))
  t.after(() => rm(root, { recursive: true, force: true }))

  await writeFile(join(root, 'app-11111111.js'), 'console.log(1)')
  await buildDictionaries({ outDir: root, minSize: 0 })

  return { root, publicBase: '/ui' }
}

for (const adapter of [ExpressAdapter, FastifyAdapter]) {
  test('Nest ' + adapter.name + ' serves owned assets and delegates misses', async t => {
    const options = await setup(t)

    class AppModule {}
    Module({})(AppModule)

    const app = await NestFactory.create(AppModule, new adapter(), {
      logger: false,
      abortOnError: false,
    })
    t.after(() => app.close())

    await installNestAssets(app, options)
    await app.listen(0, '127.0.0.1')

    const base = await app.getUrl()
    const response = await fetch(base + '/ui/app-11111111.js')
    assert.equal(response.status, 200)
    assert.equal(await response.text(), 'console.log(1)')
    assert.match(response.headers.get('use-as-dictionary'), /app-\*/)
    assert.equal((await fetch(base + '/other')).status, 404)
  })
}

test('Elysia asset route preserves application routes, GET and HEAD', async t => {
  const serve = await elysiaHandler(await setup(t))
  const app = new Elysia()
    .get('/health', () => 'ok')
    .get('/ui/*', serve)
    .head('/ui/*', serve)
  const get = (path, method) =>
    app.handle(new Request('http://localhost' + path, { method }))

  const asset = await get('/ui/app-11111111.js')
  assert.equal(await asset.text(), 'console.log(1)')
  assert.match(asset.headers.get('use-as-dictionary'), /app-\*/)

  const head = await get('/ui/app-11111111.js', 'HEAD')
  assert.equal(await head.text(), '')

  assert.equal((await get('/ui/other')).status, 404)
  const health = await get('/health')
  assert.equal(await health.text(), 'ok')
})

test('Elysia preserves host headers and drops obsolete metadata on a 406', async t => {
  const serve = await elysiaHandler(await setup(t))
  const app = new Elysia()
    .onBeforeHandle(({ set }) => {
      set.headers['Content-Length'] = '37'
      set.headers['x-host'] = 'upstream'
    })
    .get('/ui/*', serve)

  const res = await app.handle(
    new Request('http://localhost/ui/app-11111111.js', {
      headers: { 'accept-encoding': '*;q=0' },
    }),
  )
  assert.equal(res.status, 406)
  assert.equal(res.headers.get('content-length'), null)
  assert.equal(res.headers.get('x-host'), 'upstream')
})
