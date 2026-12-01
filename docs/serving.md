# Serve a release

Point the HTTP adapter at the build directory containing `dictasset.json`. Keep the original assets, their ordinary compressed siblings, and the generated dictionary variants together. Deploy each release atomically and create a new handler when switching releases. The handler indexes files at startup and serves them without running an encoder.

## Express

In an Express app using ES modules, register dictasset before the static file handler. This example serves a build under `/ui/` and assumes the current working directory contains `dist`.

```js
import express from 'express'
import { expressMiddleware } from 'dictasset/express'

const app = express()
const root = 'dist'
app.use(await expressMiddleware({
  root,
  publicBase: '/ui/',
  headers: { 'cache-control': 'public, max-age=31536000, immutable' },
}))
app.use('/ui', express.static(root))
app.listen(3000)
```

Use the immutable cache policy only when every manifest asset has a versioned URL. Express serves unlisted files through `express.static` with its own cache settings. Put access controls and CORS middleware before dictasset so they also apply to responses it serves. Keep user-specific responses outside the manifest.

## Public and upstream paths

`publicBase` is the browser-visible URL prefix for the build root. It defaults to `/`. For an asset stored under `assets` in that root, the Express example serves a URL such as `/ui/assets/editor-12345678.js`. The browser sees `/ui/assets/editor-*.js` in the registration header.

By default, dictasset matches incoming requests against `publicBase`. If a reverse proxy forwards the same request as `/assets/editor-12345678.js`, set `requestBase: '/'` and keep `publicBase: '/ui/'`. Mount the fallback static handler at the path the application receives.

## Negotiation and caching

On a first visit, a browser can receive the original asset or an ordinary Brotli or gzip representation. Eligible responses carry `Use-As-Dictionary` so the browser can retain the decoded asset. On a later visit, the browser requests the new asset at its normal URL and sends the old asset's digest in `Available-Dictionary`. If it also accepts a matching `dcb` or `dcz` variant, the server considers that variant alongside ordinary representations.

Serve over HTTPS and keep the old and new asset URLs on the same origin. If the page uses a separate asset origin, configure CORS on both asset responses and load them in CORS mode.

Configure the CDN to forward the request headers used for negotiation, including `Accept-Encoding` and `Available-Dictionary`. Honor every field in the response's `Vary`, including `Origin`, `Sec-Fetch-Mode`, and `Sec-Fetch-Site` when present. Preserve the selected bytes, `Content-Encoding`, and `Use-As-Dictionary` through the cache. A cached dictionary variant is usable only by clients with the matching dictionary.

## Other adapters

All JavaScript adapters use the same `root`, `publicBase`, `requestBase`, and `headers` options. Import the named function or plugin from the entry in the first column.

| Package entry | How to install the handler |
| --- | --- |
| `dictasset/node` | Create `const serve = await createNodeHandler(options)`. Call `serve(req, res, next)` with a fallback, or omit `next` for a 404 on misses. |
| `dictasset/express` | Register `app.use(await expressMiddleware(options))` in Express or Connect. |
| `dictasset/fastify` | Call `await app.register(fastifyPlugin, options)` in the static routes' scope. |
| `dictasset/koa` | Register `app.use(await koaMiddleware(options))`. |
| `dictasset/hono` | Register `app.use('*', await honoMiddleware(options))`. |
| `dictasset/h3`, `dictasset/h3-v2` | Use the entry for H3 v1 or v2 respectively and register `app.use(await h3Middleware(options))`. |
| `dictasset/hapi` | Register `await server.register({ plugin: hapiPlugin, options })`. |
| `dictasset/nest` | Call `await installNestAssets(app, options)` before `app.init()` or `app.listen()`. Supports Express and Fastify. |
| `dictasset/elysia` | Create `const serve = await elysiaHandler(options)`. Register `app.get('/ui/*', serve).head('/ui/*', serve)` for a dedicated asset route. Misses on that route return 404. |
| `dictasset/fetch` | Create `const serve = await createFetchHandler(options)`. Call `await serve(request)` and delegate to your fallback when it returns `undefined`. Requires a Node-compatible filesystem. |

For Go, open the same release from a directory or an embedded `fs.FS` and wrap your existing static handler with `assets.Handler(next)`. [Go middleware and mount examples](../packages/go/README.md)
