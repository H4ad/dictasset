# Serve a release

Point the server at the finished build directory containing `dictasset.json`. Deploy the original assets, their ordinary compressed siblings and their dictionary variants together. The handler indexes that directory at startup. Keep it intact while requests are running and open a new handler when switching releases. Serving needs no encoder.

[Node HTTP](#node-http) · [Express and Connect](#express-and-connect) · [Fastify](#fastify) · [Koa](#koa) · [Hono](#hono) · [H3 v1](#h3-v1) · [H3 v2](#h3-v2) · [Hapi](#hapi) · [NestJS](#nestjs) · [Elysia](#elysia) · [Fetch](#fetch) · [Go](#go)

## Choose the public mount

The examples use a directory named `dist` in the server's working directory. Its `assets/editor-12345678.js` is publicly reachable at `/ui/assets/editor-12345678.js`. All JavaScript adapters take the same options.

| Option | What to pass |
| --- | --- |
| `root` | The path to the build directory on the server, including when using a Fetch-based framework. |
| `publicBase` | The browser-visible URL prefix of that directory, here `/ui/`. It defaults to `/`. The browser's dictionary registration uses this prefix. |
| `requestBase` | The prefix the handler receives. It defaults to `publicBase`. If a reverse proxy forwards the example asset as `/assets/editor-12345678.js`, use `requestBase: '/'` and keep `publicBase: '/ui/'`. |
| `headers` | Response headers to apply to managed assets, such as cache policy. Use immutable caching only for versioned URLs. |

The examples assume every manifest asset has a versioned URL that changes with its contents. They give those assets one year of freshness. Choose a `max-age` that covers the time between a visitor's first download and the upgrade you want to compress. A browser can offer a cached dictionary while it is fresh or when HTTP caching rules explicitly allow stale reuse. [RFC 9842, section 2.2.1](https://www.rfc-editor.org/rfc/rfc9842.html#section-2.2.1)

Keep your existing handler for public files outside the manifest, such as HTML and icons. Put access controls and CORS policy where they apply to the negotiated responses as well. Keep user-specific responses outside the manifest.

Mount dictasset wherever a static handler can serve the release directory. Within that mount, dictasset reserves the manifest, its staging directory, dictionary sidecars and the indexed assets’ ordinary compressed siblings, including case variants. A separate static mount or CDN origin serving the same directory needs its own private-file rules.

## Node HTTP

For a standalone asset server, use the handler directly as the request listener. It serves GET and HEAD for manifest assets and returns 404 for misses.

```js
import { createServer } from 'node:http'
import { createNodeHandler } from 'dictasset/node'

const serve = await createNodeHandler({
  root: 'dist',
  publicBase: '/ui/',
  headers: { 'cache-control': 'public, max-age=31536000, immutable' },
})
createServer(serve).listen(3000)
```

In a server with an existing request listener, pass a third argument to `serve(req, res, next)`. It calls `next()` on a miss and `next(error)` on a handling error.

## Express and Connect

Mount dictasset and the static fallback at the same prefix, with dictasset first. Express strips the prefix before calling either handler, so use `requestBase: '/'`. Keep `publicBase: '/ui/'` for the URL the browser learns. This gives both handlers the same path for the private-file check and lets unlisted HTML files reach the fallback.

```js
import express from 'express'
import { expressMiddleware } from 'dictasset/express'

const app = express()
const root = 'dist'
const assets = await expressMiddleware({
  root,
  publicBase: '/ui/',
  requestBase: '/',
  headers: { 'cache-control': 'public, max-age=31536000, immutable' },
})
app.use('/ui', assets, express.static(root))
app.listen(3000)
```

Connect takes one handler per `use` call. Register both handlers at the same mount.

```js
import connect from 'connect'
import serveStatic from 'serve-static'
import { expressMiddleware } from 'dictasset/express'

const app = connect()
const root = 'dist'
const assets = await expressMiddleware({
  root,
  publicBase: '/ui/',
  requestBase: '/',
  headers: { 'cache-control': 'public, max-age=31536000, immutable' },
})
app.use('/ui', assets)
app.use('/ui', serveStatic(root))
app.listen(3000)
```

## Fastify

Register the plugin in the same scope as your public files. It uses the `onSend` hook, so an asset listed in the manifest can be served even without a route for that filename. The host keeps control of non-asset routes and explicit errors, including a 403 set on the Fastify reply or returned in a Fetch `Response`.

```js
import Fastify from 'fastify'
import { fastifyPlugin } from 'dictasset/fastify'

const app = Fastify()
await app.register(fastifyPlugin, {
  root: 'dist',
  publicBase: '/ui/',
  headers: { 'cache-control': 'public, max-age=31536000, immutable' },
})
app.get('/health', async () => ({ status: 'ok' }))
await app.listen({ port: 3000 })
```

## Koa

Add the middleware before middleware that handles other public files or application routes. It calls `next()` for unlisted paths.

```js
import Koa from 'koa'
import { koaMiddleware } from 'dictasset/koa'

const app = new Koa()
app.use(await koaMiddleware({
  root: 'dist',
  publicBase: '/ui/',
  headers: { 'cache-control': 'public, max-age=31536000, immutable' },
}))
app.use(ctx => {
  if (ctx.path === '/health') ctx.body = 'ok'
})
app.listen(3000)
```

## Hono

Mount the middleware on the public prefix and use Hono's usual routes after it. Run the app on a host with filesystem access to the release.

```js
import { Hono } from 'hono'
import { honoMiddleware } from 'dictasset/hono'

const app = new Hono()
app.use('/ui/*', await honoMiddleware({
  root: 'dist',
  publicBase: '/ui/',
  headers: { 'cache-control': 'public, max-age=31536000, immutable' },
}))
app.get('/health', ctx => ctx.text('ok'))

export default app
```

## H3 v1

Use the Node event-handler entry with `createApp`. A managed asset writes its response to the Node stream. Other requests can continue to later handlers.

```js
import { createServer } from 'node:http'
import { createApp, eventHandler, toNodeListener } from 'h3'
import { h3Middleware } from 'dictasset/h3'

const app = createApp()
app.use(eventHandler(await h3Middleware({
  root: 'dist',
  publicBase: '/ui/',
  headers: { 'cache-control': 'public, max-age=31536000, immutable' },
})))
app.use('/health', eventHandler(() => 'ok'))
createServer(toNodeListener(app)).listen(3000)
```

## H3 v2

With version 2 of the `h3` package, use the Fetch-based entry. The middleware returns a response for a managed asset and calls H3's `next()` on a miss. The resulting app exposes `app.fetch(request)`.

```js
import { H3 } from 'h3'
import { h3Middleware } from 'dictasset/h3-v2'

const app = new H3()
app.use(await h3Middleware({
  root: 'dist',
  publicBase: '/ui/',
  headers: { 'cache-control': 'public, max-age=31536000, immutable' },
}))
app.get('/health', () => 'ok')

export default app
```

## Hapi

Register the plugin on the server. Its `onPreResponse` extension can serve a manifest asset when Hapi has no matching route. Unlisted routes keep their original responses, and a route that explicitly denies access keeps its error status.

```js
import Hapi from '@hapi/hapi'
import { hapiPlugin } from 'dictasset/hapi'

const server = Hapi.server({ port: 3000 })
await server.register({
  plugin: hapiPlugin,
  options: {
    root: 'dist',
    publicBase: '/ui/',
    headers: { 'cache-control': 'public, max-age=31536000, immutable' },
  },
})
server.route({ method: 'GET', path: '/health', handler: () => 'ok' })
await server.start()
```

## NestJS

Install the adapter during bootstrap, before `app.init()` or `app.listen()`. In an existing Nest app using the default Express platform, put this call before adding a static fallback.

```ts
import { NestFactory } from '@nestjs/core'
import { installNestAssets } from 'dictasset/nest'
import { AppModule } from './app.module'

const app = await NestFactory.create(AppModule)
await installNestAssets(app, {
  root: 'dist',
  publicBase: '/ui/',
  headers: { 'cache-control': 'public, max-age=31536000, immutable' },
})
await app.listen(3000)
```

For a Nest app using Fastify, keep the same installation call and provide your Fastify adapter when creating the application. dictasset registers its Fastify plugin on the underlying instance.

```ts
import { NestFactory } from '@nestjs/core'
import { FastifyAdapter } from '@nestjs/platform-fastify'
import { installNestAssets } from 'dictasset/nest'
import { AppModule } from './app.module'

const app = await NestFactory.create(AppModule, new FastifyAdapter())
await installNestAssets(app, {
  root: 'dist',
  publicBase: '/ui/',
  headers: { 'cache-control': 'public, max-age=31536000, immutable' },
})
await app.listen(3000)
```

## Elysia

Register GET and HEAD on a dedicated public asset route. This handler returns 404 for unknown files on that route. If the rest of your site also lives under `/ui/`, narrow the wildcard to `/ui/assets/*` while keeping `publicBase` at the URL of the build root.

```js
import { Elysia } from 'elysia'
import { elysiaHandler } from 'dictasset/elysia'

const serve = await elysiaHandler({
  root: 'dist',
  publicBase: '/ui/',
  headers: { 'cache-control': 'public, max-age=31536000, immutable' },
})
const app = new Elysia()
  .get('/health', () => 'ok')
  .get('/ui/*', serve)
  .head('/ui/*', serve)

export default app
```

## Fetch

Use the Fetch adapter in a server that accepts a `Request` and can read a Node-compatible filesystem. Create the handler once. It returns a `Response` for managed requests or `undefined` when your app should continue routing.

```js
import { createFetchHandler } from 'dictasset/fetch'

const serve = await createFetchHandler({
  root: 'dist',
  publicBase: '/ui/',
  headers: { 'cache-control': 'public, max-age=31536000, immutable' },
})

export async function handleRequest(request) {
  const asset = await serve(request)
  if (asset) return asset

  if (new URL(request.url).pathname === '/health') return new Response('ok')
  return new Response(null, { status: 404 })
}
```

## Go

Open the same release with the Go module and wrap your existing static handler. This function mounts a build under `/ui/`. A caller can pass the result to `http.ListenAndServe`.

```go
import (
    "net/http"
    "os"

    "github.com/H4ad/dictasset/packages/go"
)

func frontend(directory string) (http.Handler, error) {
    files := os.DirFS(directory)
    assets, err := dictasset.Open(files, dictasset.Options{PublicBase: "/ui"})
    if err != nil {
        return nil, err
    }
    fallback := http.StripPrefix("/ui/", http.FileServerFS(files))
    return assets.Handler(fallback), nil
}
```

Set `Cache-Control: public, max-age=31536000, immutable` on successful versioned asset responses in your Go cache middleware or CDN. Keep a separate policy for unversioned files such as HTML.

For a stripped proxy prefix or an embedded build, see the [Go middleware guide](../packages/go/README.md).

## Negotiation and caching

On a first visit, a browser can receive the original asset or an ordinary Brotli or gzip representation. Eligible responses carry `Use-As-Dictionary` so the browser can retain the decoded asset. On a later visit, the browser requests the new asset at its normal URL and sends the old asset's digest in `Available-Dictionary`. If it also accepts a matching `dcb` or `dcz` variant, the server considers that variant alongside ordinary representations.

Serve over HTTPS and keep the old and new asset URLs on the same origin. If the page uses a separate asset origin, configure CORS on both asset responses and load them in CORS mode.

Configure the CDN to forward the request headers used for negotiation, including `Accept-Encoding` and `Available-Dictionary`. Honor every field in the response's `Vary`, including `Origin`, `Sec-Fetch-Mode`, and `Sec-Fetch-Site` when present. Preserve the selected bytes, `Content-Encoding`, and `Use-As-Dictionary` through the cache. To check a deployed asset pair, follow the [release verification guide](verification.md).
