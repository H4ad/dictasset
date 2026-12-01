import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { cp, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import Shot from '@hapi/shot'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { after, before, test } from 'node:test'
import { gzipSync } from 'node:zlib'
import express from 'express'
import Fastify from 'fastify'
import Koa from 'koa'
import { Hono } from 'hono'
import { createApp, eventHandler, toNodeListener } from 'h3'
import { createFetchHandler } from '../src/http/fetch.js'
import { createNodeHandler } from '../src/http/node.js'
import { expressMiddleware } from '../src/http/express.js'
import { fastifyPlugin } from '../src/http/fastify.js'
import { koaMiddleware } from '../src/http/koa.js'
import { honoMiddleware } from '../src/http/hono.js'
import { h3Middleware } from '../src/http/h3.js'

const path = 'assets/app-abcdefgh.js'
const text =
  'export const content = "' +
  Array.from({ length: 80 }, (_, i) => i * i + ',').join('') +
  '"'
const digest = data => createHash('sha256').update(data).digest()
const sha256 = digest(text).toString('hex')
const prior = digest('cached release')
const variant = path + '.' + prior.toString('hex') + '.dcz'
const bytes = Buffer.concat([
  Buffer.from([0x5e, 0x2a, 0x4d, 0x18, 32, 0, 0, 0]),
  prior,
  Buffer.from([1]),
])

const dictionaryHeaders = {
  'accept-encoding': 'gzip, dcz',
  'available-dictionary': ':' + prior.toString('base64') + ':',
}

let root
let options
let fetchAsset

before(async () => {
  root = await mkdtemp(join(tmpdir(), 'dictasset-http-'))
  await mkdir(join(root, 'assets'))
  await Promise.all([
    writeFile(join(root, path), text),
    writeFile(join(root, 'index.html'), '<p>public</p>'),
    writeFile(join(root, path + '.gz'), gzipSync(text)),
    writeFile(join(root, variant), bytes),
    writeFile(
      join(root, 'dictasset.json'),
      JSON.stringify({
        version: 1,
        assets: [
          {
            path,
            family: 'app',
            sha256,
            registration: { match: 'assets/app-*.js', destination: 'script' },
            variants: [
              {
                path: variant,
                encoding: 'dcz',
                size: bytes.length,
                dictionary: prior.toString('hex'),
              },
            ],
          },
        ],
      }),
    ),
  ])

  options = {
    root,
    publicBase: '/ui/',
    headers: { 'cache-control': 'public, max-age=7200', vary: 'x-tenant' },
  }
  fetchAsset = await createFetchHandler(options)
})

after(async () => {
  if (root) {
    await rm(root, { recursive: true, force: true })
  }
})

function fetchRequest(headers, filename = path, method = 'GET') {
  return fetchAsset(new Request('http://localhost/ui/' + filename, { headers, method }))
}

test('cold clients receive the entire asset and learn the scope for a later release', async () => {
  const res = await fetchRequest({})
  assert.equal(await res.text(), text)
  assert.equal(
    res.headers.get('use-as-dictionary'),
    'match="/ui/assets/app-*.js", match-dest=("script")',
  )
  assert.equal(res.headers.get('cache-control'), options.headers['cache-control'])
  assert.match(res.headers.get('vary'), /x-tenant/)
  assert.match(res.headers.get('vary'), /available-dictionary/)
})

test('the exact dictionary hash and an explicit acceptable encoding select a framed variant', async () => {
  const res = await fetchRequest(dictionaryHeaders)
  assert.equal(res.headers.get('content-encoding'), 'dcz')
  assert.match(res.headers.get('content-type'), /javascript/)
  assert.equal(res.headers.get('content-length'), String(bytes.length))
  assert.deepEqual(Buffer.from(await res.arrayBuffer()), bytes)

  for (const value of ['*', 'dcz;q=0, gzip', 'dcz;q=0.1, gzip;q=0.9']) {
    const ordinary = await fetchRequest({
      ...dictionaryHeaders,
      'accept-encoding': value,
    })
    assert.equal(ordinary.headers.get('content-encoding'), 'gzip')
    await ordinary.body.cancel()
  }

  const wrong = await fetchRequest({
    ...dictionaryHeaders,
    'available-dictionary': ':wrong:',
  })
  assert.equal(wrong.headers.get('content-encoding'), 'gzip')
  await wrong.body.cancel()
})

test('ranges, conditional requests and HEAD operate on the selected representation', async () => {
  const partial = await fetchRequest({ ...dictionaryHeaders, range: 'bytes=0-5' })
  assert.equal(partial.status, 206)
  assert.equal(partial.headers.get('use-as-dictionary'), null)
  assert.equal(await partial.text(), text.slice(0, 6))

  const head = await fetchRequest(dictionaryHeaders, path, 'HEAD')
  assert.equal(head.body, null)
  assert.equal(head.headers.get('content-encoding'), 'dcz')

  for (const headers of [{}, dictionaryHeaders]) {
    const full = await fetchRequest(headers, path, 'HEAD')
    const ranged = await fetchRequest({ ...headers, range: 'bytes=0-2' }, path, 'HEAD')
    assert.equal(ranged.status, 200)
    assert.equal(ranged.body, null)
    assert.deepEqual([...ranged.headers], [...full.headers])
  }

  const cached = await fetchRequest({
    ...dictionaryHeaders,
    'if-none-match': head.headers.get('etag'),
  })
  assert.equal(cached.status, 304)
  assert.equal(cached.body, null)
  assert.equal(
    (await fetchRequest({ 'accept-encoding': 'identity;q=0, *;q=0' })).status,
    406,
  )
})

test('Fetch leaves unknown routes to the host, rejects private artifacts and unreadable cross-origin deltas', async () => {
  assert.equal(await fetchRequest({}, 'settings'), undefined)

  for (const name of ['dictasset.json', '.dictasset/internal', variant, path + '.gz']) {
    assert.equal((await fetchRequest({}, name)).status, 404)
  }

  const unsafe = await fetchRequest({
    ...dictionaryHeaders,
    origin: 'https://other.example',
    'sec-fetch-site': 'cross-site',
    'sec-fetch-mode': 'no-cors',
  })
  assert.equal(unsafe.headers.get('content-encoding'), 'gzip')
  assert.equal(unsafe.headers.get('use-as-dictionary'), null)
  await unsafe.body.cancel()
})

test('empty negotiation errors discard asset metadata and keep Vary', async t => {
  const deployment = await mkdtemp(join(tmpdir(), 'dictasset-missing-'))
  t.after(() => rm(deployment, { recursive: true, force: true }))
  await cp(root, deployment, { recursive: true })
  const handle = await createFetchHandler({ ...options, root: deployment })
  await rm(join(deployment, path))

  const existing = {
    'content-length': '37',
    'content-language': 'en',
    'content-location': '/old',
    'content-encoding': 'gzip',
    'content-range': 'bytes 0-36/50',
    'content-type': 'application/javascript',
    'accept-ranges': 'bytes',
    etag: '"previous"',
    'last-modified': new Date(0).toUTCString(),
    'use-as-dictionary': 'match="/*"',
  }

  for (const [encoding, status] of [
    ['*;q=0', 406],
    ['identity', 404],
  ]) {
    const req = new Request('http://localhost/ui/' + path, {
      headers: { 'accept-encoding': encoding },
    })
    const res = await handle(req, { ...existing, vary: 'x-host' })
    assert.equal(res.status, status)
    assert.equal(res.body, null)

    for (const key of Object.keys(existing)) {
      assert.equal(res.headers.get(key), null, key)
    }

    assert.match(res.headers.get('vary'), /accept-encoding/)
    assert.match(res.headers.get('vary'), /x-host/)
  }
})

test('refuses an asset whose symlink leaves the deployment root', async () => {
  const sandbox = await mkdtemp(join(tmpdir(), 'dictasset-link-'))
  try {
    await symlink(join(root, path), join(sandbox, 'external.js'))
    await writeFile(
      join(sandbox, 'dictasset.json'),
      JSON.stringify({
        version: 1,
        assets: [{ path: 'external.js', family: 'external', sha256, variants: [] }],
      }),
    )

    await assert.rejects(createFetchHandler({ root: sandbox }), /inaccessible/)
  } finally {
    await rm(sandbox, { recursive: true, force: true })
  }
})

function nodeAPI(listener, base = '/ui/') {
  return async (name, method = 'GET') => {
    // Express sets both prototypes. Retain Shot's stream teardown and byte capture.
    const res = await Shot.inject(
      (req, res) => {
        req._destroy = req._destroy.bind(req)

        for (const name of ['writeHead', 'write', 'end']) {
          res[name] = res[name].bind(res)
        }

        listener(req, res)
      },
      { url: base + name, method, headers: dictionaryHeaders },
    )

    return { code: res.statusCode, headers: res.headers, body: res.rawPayload }
  }
}

async function verifyAdapter(send) {
  const asset = await send(path)
  assert.equal(asset.code, 200)
  assert.equal(asset.headers['cache-control'], options.headers['cache-control'])
  assert.equal(asset.headers['content-encoding'], 'dcz')
  assert.deepEqual(asset.body, bytes)

  const head = await send(path, 'HEAD')
  assert.equal(head.body.length, 0)
  assert.equal(head.headers['content-length'], String(bytes.length))
  assert.equal(head.headers['content-encoding'], 'dcz')

  assert.equal((await send('dictasset.json')).code, 404)
  assert.equal((await send('application')).body.toString(), 'fallback')
}

test('Node, Express with a mount, Koa and H3 delegate unlisted paths', async () => {
  const plain = await createNodeHandler(options)
  await verifyAdapter(nodeAPI((req, res) => plain(req, res, () => res.end('fallback'))))

  const app = express()
  app.use('/ui', await expressMiddleware(options))
  app.use((_req, res) => res.send('fallback'))
  await verifyAdapter(nodeAPI(app))

  const koa = new Koa()
  koa.use(await koaMiddleware(options))
  koa.use(ctx => {
    ctx.body = 'fallback'
  })
  await verifyAdapter(nodeAPI(koa.callback()))

  const h3 = createApp()
  h3.use(eventHandler(await h3Middleware(options)))
  h3.use(eventHandler(() => 'fallback'))
  await verifyAdapter(nodeAPI(toNodeListener(h3)))
})

test('Fastify plugin handles assets within registration scope and permits other routes', async t => {
  const app = Fastify()
  t.after(() => app.close())
  await app.register(fastifyPlugin, options)
  app.get('/ui/application', () => 'fallback')

  await verifyAdapter(async (name, method = 'GET') => {
    const res = await app.inject({
      url: '/ui/' + name,
      method,
      headers: dictionaryHeaders,
    })
    return { code: res.statusCode, headers: res.headers, body: res.rawPayload }
  })
})

test('Fastify uses its configured query delimiter for asset routes', async t => {
  for (const useSemicolonDelimiter of [true, false]) {
    const app = Fastify({ routerOptions: { useSemicolonDelimiter } })
    t.after(() => app.close())
    await app.register(fastifyPlugin, options)
    app.get('/ui/*', () => 'fallback')

    const res = await app.inject('/ui/' + path + ';theme=light')
    assert.equal(res.payload, useSemicolonDelimiter ? text : 'fallback')
  }
})

test('Fastify keeps an access denial for a manifest URL', async t => {
  const app = Fastify()
  t.after(() => app.close())
  await app.register(fastifyPlugin, options)
  app.get('/ui/' + path, (_, reply) => reply.code(403).send('access denied'))

  const res = await app.inject({ url: '/ui/' + path, headers: dictionaryHeaders })
  assert.equal(res.statusCode, 403)
  assert.equal(res.payload, 'access denied')
})

test('Fastify respects the status and headers of a native Response', async t => {
  const app = Fastify()
  t.after(() => app.close())
  await app.register(fastifyPlugin, options)
  app.get('/ui/' + path, request => {
    const status = request.headers['x-result'] === 'denied' ? 403 : 200
    return new Response('route body', { status, headers: { 'cache-control': 'private' } })
  })

  const denied = await app.inject({
    url: '/ui/' + path,
    headers: { 'x-result': 'denied' },
  })
  assert.equal(denied.statusCode, 403)
  assert.equal(denied.payload, 'route body')
  assert.equal(denied.headers['cache-control'], 'private')

  const asset = await app.inject('/ui/' + path)
  assert.equal(asset.statusCode, 200)
  assert.equal(asset.payload, text)
  assert.equal(asset.headers['cache-control'], 'private')
})

test('Fastify releases each discarded response body on GET and HEAD', async t => {
  const app = Fastify({ exposeHeadRoutes: false })
  t.after(() => app.close())
  await app.register(fastifyPlugin, options)

  let discarded = 0
  app.route({
    method: ['GET', 'HEAD'],
    url: '/ui/' + path,
    handler(request) {
      if (request.headers['x-body'] === 'node') {
        return new Readable({
          read() {},
          destroy(error, done) {
            discarded++
            done(error)
          },
        })
      }

      const body = new ReadableStream({
        cancel() {
          discarded++
        },
      })
      if (request.headers['x-body'] === 'response') {
        return new Response(body)
      }

      return body
    },
  })

  for (const method of ['GET', 'HEAD']) {
    for (const kind of ['node', 'web', 'response']) {
      discarded = 0
      const res = await app.inject({
        method,
        url: '/ui/' + path,
        headers: { 'x-body': kind },
      })
      assert.equal(res.statusCode, 200)
      assert.equal(res.payload, method === 'HEAD' ? '' : text)
      assert.equal(discarded, 1, method + ' ' + kind)
    }
  }
})

test('Fastify checks private filenames before returning host partial or cached responses', async t => {
  const app = Fastify()
  t.after(() => app.close())
  await app.register(fastifyPlugin, options)
  app.get('/ui/*', (request, reply) => {
    if (request.headers['if-none-match']) {
      return new Response(null, { status: 304 })
    }

    return reply.code(206).send('part')
  })

  for (const [headers, status] of [
    [{}, 206],
    [{ 'if-none-match': '"current"' }, 304],
  ]) {
    const publicFile = await app.inject({ url: '/ui/' + path, headers })
    assert.equal(publicFile.statusCode, status)
    const internal = await app.inject({ url: '/ui/dictasset.json', headers })
    assert.equal(internal.statusCode, 404)
    assert.equal(internal.payload, '')
  }
})

test('Fastify sends each upstream cookie once on assets and fallback routes', async t => {
  const app = Fastify()
  t.after(() => app.close())

  const cookies = ['first=1; Path=/', 'second=2; Path=/']
  app.addHook('onRequest', async (_request, reply) => {
    for (const cookie of cookies) {
      reply.header('set-cookie', cookie)
    }
  })

  await app.register(fastifyPlugin, options)
  app.get('/ui/application', () => 'fallback')

  for (const name of [path, 'application']) {
    const res = await app.inject('/ui/' + name)
    assert.equal(res.statusCode, 200)
    assert.deepEqual(res.headers['set-cookie'], cookies)
  }
})

test('Hono middleware delegates ordinary routes and returns the selected bytes', async () => {
  const app = new Hono()
  app.use('/ui/*', async (ctx, next) => {
    ctx.header('vary', 'x-from-host')
    await next()
  })
  app.use('/ui/*', await honoMiddleware(options))
  app.get('/ui/application', ctx => ctx.text('fallback'))

  await verifyAdapter(async (name, method = 'GET') => {
    const res = await app.request('/ui/' + name, { method, headers: dictionaryHeaders })
    if (name === path) {
      assert.match(res.headers.get('vary'), /x-from-host/)
      assert.match(res.headers.get('vary'), /available-dictionary/)
    }

    return {
      code: res.status,
      headers: Object.fromEntries(res.headers),
      body: Buffer.from(await res.arrayBuffer()),
    }
  })
})

test('H3 v2 uses the Fetch-based middleware lifecycle', async () => {
  const { H3 } = await import('h3-v2')
  const { h3Middleware: middleware } = await import('../src/http/h3-v2.js')
  const app = new H3()
    .use(await middleware(options))
    .get('/ui/application', () => 'fallback')

  await verifyAdapter(async (name, method = 'GET') => {
    const response = await app.fetch(
      new Request('http://localhost/ui/' + name, { method, headers: dictionaryHeaders }),
    )

    return {
      code: response.status,
      headers: Object.fromEntries(response.headers),
      body: Buffer.from(await response.arrayBuffer()),
    }
  })
})

test('H3 v2 sends each configured and staged cookie once', async () => {
  const { H3 } = await import('h3-v2')
  const { h3Middleware: middleware } = await import('../src/http/h3-v2.js')
  const configured = 'asset=1; Path=/ui'
  const staged = ['theme=dark; Path=/', 'locale=en; Path=/']
  const app = new H3()
    .use((event, next) => {
      for (const cookie of staged) {
        event.res.headers.append('set-cookie', cookie)
      }

      return next()
    })
    .use(await middleware({ ...options, headers: { 'set-cookie': configured } }))
    .get('/ui/application', () => 'fallback')

  const asset = await app.fetch(new Request('http://localhost/ui/' + path))
  assert.deepEqual(asset.headers.getSetCookie(), [configured, ...staged])
  assert.equal(await asset.text(), text)

  const refused = await app.fetch(
    new Request('http://localhost/ui/' + path, {
      headers: { 'accept-encoding': '*;q=0' },
    }),
  )
  assert.equal(refused.status, 406)
  assert.deepEqual(refused.headers.getSetCookie(), [configured, ...staged])

  const fallback = await app.fetch(new Request('http://localhost/ui/application'))
  assert.deepEqual(fallback.headers.getSetCookie(), staged)
})

test('Hapi serves manifest assets and leaves application routes to their handlers', async t => {
  const { default: Hapi } = await import('@hapi/hapi')
  const { hapiPlugin } = await import('../src/http/hapi.js')
  const app = Hapi.server()
  t.after(() => app.stop())

  await app.register({ plugin: hapiPlugin, options })
  app.route({ method: 'GET', path: '/ui/application', handler: () => 'fallback' })
  app.route({
    method: 'GET',
    path: '/ui/' + path,
    handler: (request, toolkit) =>
      request.headers['x-deny'] ? toolkit.response('access denied').code(403) : 'asset',
  })

  const denied = await app.inject({
    url: '/ui/' + path,
    headers: { ...dictionaryHeaders, 'x-deny': '1' },
  })
  assert.equal(denied.statusCode, 403)
  assert.equal(denied.payload, 'access denied')

  await verifyAdapter(async (name, method = 'GET') => {
    const res = await app.inject({
      url: '/ui/' + name,
      method,
      headers: dictionaryHeaders,
    })
    return { code: res.statusCode, headers: res.headers, body: res.rawPayload }
  })
})

test('Hapi removes stale raw response headers after negotiation fails', async t => {
  const { default: Hapi } = await import('@hapi/hapi')
  const { hapiPlugin } = await import('../src/http/hapi.js')
  const app = Hapi.server()
  t.after(() => app.stop())

  app.ext('onRequest', (request, toolkit) => {
    request.raw.res.setHeader('content-encoding', 'gzip')
    return toolkit.continue
  })
  await app.register({ plugin: hapiPlugin, options })

  const res = await app.inject({
    url: '/ui/' + path,
    headers: { 'accept-encoding': '*;q=0' },
  })
  assert.equal(res.statusCode, 406)
  assert.equal(res.headers['content-encoding'], undefined)
})

test('Hapi can select an asset when the host has no matching route', async t => {
  const { default: Hapi } = await import('@hapi/hapi')
  const { hapiPlugin } = await import('../src/http/hapi.js')
  const app = Hapi.server()
  t.after(() => app.stop())
  await app.register({ plugin: hapiPlugin, options })

  const res = await app.inject({ url: '/ui/' + path, headers: dictionaryHeaders })
  assert.equal(res.statusCode, 200)
  assert.deepEqual(res.rawPayload, bytes)
})

test('Hapi preserves public partial responses and applies its private-file policy', async t => {
  const { default: Hapi } = await import('@hapi/hapi')
  const { hapiPlugin } = await import('../src/http/hapi.js')
  const app = Hapi.server()
  t.after(() => app.stop())
  await app.register({ plugin: hapiPlugin, options })
  app.route({
    method: 'GET',
    path: '/ui/{name*}',
    handler: (_request, toolkit) => toolkit.response('part').code(206),
  })

  const publicPart = await app.inject('/ui/' + path)
  const reserved = await app.inject('/ui/dictasset.json')

  assert.equal(publicPart.statusCode, 206)
  assert.equal(publicPart.payload, 'part')
  assert.equal(reserved.statusCode, 404)
  assert.equal(reserved.payload, '')
})

test('requestBase serves stripped request paths and advertises the browser-visible public mount', async () => {
  const split = { ...options, publicBase: '/ui', requestBase: '/' }
  const app = express()
  app.use('/ui', await expressMiddleware(split), express.static(root))

  const send = nodeAPI(app)
  const response = await send(path)
  assert.deepEqual(response.body, bytes)
  assert.equal(
    response.headers['use-as-dictionary'],
    'match="/ui/assets/app-*.js", match-dest=("script")',
  )
  assert.equal((await send('dictasset.json')).code, 404)
  const alternateMount = nodeAPI(app, '/UI/')
  assert.equal((await alternateMount('dictasset.json')).code, 404)
  assert.equal((await alternateMount(variant)).code, 404)
  assert.equal((await alternateMount('index.html')).body.toString(), '<p>public</p>')

  const fetchHandler = await createFetchHandler(split)
  const req = new Request('http://localhost/' + path, { headers: dictionaryHeaders })
  const external = await fetchHandler(req)
  assert.equal(
    external.headers.get('use-as-dictionary'),
    response.headers['use-as-dictionary'],
  )
  assert.deepEqual(Buffer.from(await external.arrayBuffer()), bytes)
  assert.equal(await fetchHandler(new Request('http://localhost/ui/' + path)), undefined)
})

test('global Express middleware protects private files across mounting policies', async () => {
  for (const caseSensitive of [false, true]) {
    const app = express()
    app.set('case sensitive routing', !caseSensitive)
    const router = express.Router({ caseSensitive })
    router.use('/ui', express.static(root))
    app.use(await expressMiddleware(options))
    app.use(router)
    app.use((_req, res) => res.status(418).end())

    const send = nodeAPI(app, '/UI/')
    assert.equal((await send('dictasset.json')).code, 404)
    assert.equal((await send(path + '.gz')).code, 404)
    assert.equal((await send('index.html')).code, caseSensitive ? 418 : 200)
  }
})
