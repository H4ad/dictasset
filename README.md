# dictasset

Returning visitors can download a changed JavaScript or CSS asset compressed against the version they already have. dictasset builds and verifies those representations at release time. Its HTTP adapters serve them using [Compression Dictionary Transport (RFC 9842)](https://www.rfc-editor.org/rfc/rfc9842.html). A first visit uses the normal asset and can register it for the next upgrade.

## Build a release

Use Node 22.14 or newer and pnpm. To encode historical variants, install the Zstandard CLI (1.5+) and Brotli CLI (1.1+ with dictionary support). Serving a release needs neither encoder.

```sh
pnpm add dictasset
pnpm exec dictasset build --out dist --previous releases/last
```

Omit `--previous` for your first release. For later releases, pass it once per previously deployed build. Keep original uncompressed asset bytes alongside each build's manifest. Old build directories without a manifest also work when their naming and registration policy are known. Build after minification and ordinary precompression. Deploy the whole output atomically, then open a new middleware instance for that release.

For Vite, the build step can run inside your production client build:

```ts
import { defineConfig } from 'vite'
import dictionaries from 'dictasset/vite'

export default defineConfig({
  plugins: [dictionaries({ previous: ['releases/last'] })],
})
```

Use an empty list until the first release exists. To add the step after restoring an already-built frontend in CI:

```js
import { buildDictionaries } from 'dictasset'

const manifest = await buildDictionaries({
  outDir: 'dist',
  previous: ['releases/stable', 'releases/older'],
  onReport(report) {
    console.log(report.variantBytes, report.registrationSkips)
  },
})
```

The default filename rules recognize `assets/editor-AbC12_-3.js` and `chunks/editor.713d82ab.css`, including nested directories. A build emits `dictasset.json` even with empty history. Its registration entries allow browsers to retain today's files. Its variants list describes files compressed against eligible older releases.

### Bundler entries

| Import | Where to install it |
| --- | --- |
| `dictasset/vite` | Vite production client plugins |
| `dictasset/rollup`, `dictasset/rolldown` | Bundler plugins, with a disk output file or directory |
| `dictasset/webpack`, `dictasset/rspack` | Production browser compiler plugins |
| `dictasset/rsbuild` | Rsbuild plugins, for web output environments |
| `dictasset/esbuild` | Browser build plugins, with disk writes enabled |
| `dictasset/bun` | Browser-targeted `Bun.build` plugins, with an output directory and Bun 1.3+ |
| `dictasset/farm` | Farm production plugins, emitted as part of its resource map |
| `dictasset/parcel` | Parcel 2 release reporter. [Parcel configuration](docs/parcel.md) |
| `dictasset/unplugin` | The unplugin instance exposing the bundler factories |

Use the plugin last among plugins that modify asset bytes. For frameworks that finalize or relocate browser files after bundling, run the CLI against the deployed client directory in the release job. This also works for static exports and build systems without an output hook.

### Custom filenames and release policy

A family is a stable identity across releases. A match is the public path pattern the browser can use to recognize a successor. Return both from `identify` if your naming differs:

```js
await buildDictionaries({
  outDir: 'dist',
  previous: ['releases/last'],
  identify(path) {
    if (/^chunks\/editor\.[a-z0-9]+\.js$/.test(path)) {
      return { family: 'editor-js', match: 'chunks/editor.*.js', destination: 'script' }
    }
    return null
  },
})
```

The callback replaces the default rule. A match is relative to the deployment mount, has exactly one wildcard, and must match the file itself. Use literal URL-safe names and a stable prefix or suffix. Hash-only filenames sharing a directory often have no selective pattern. Ambiguous patterns and files under `minSize` (default 8192 bytes) are skipped for registration. A small current file can still receive a delta made with a larger old dictionary.

The default encodings are `dcb` and `dcz`. `minSavings` defaults to 0.1 relative to the smallest available ordinary representation, using compressed siblings or an in-memory gzip estimate. `concurrency` limits parallel assets. Every retained delta is decoded against the historical bytes and compared with its target. To see why the build skipped an asset or rejected a variant, pass `--report /tmp/build-report.json` to the CLI or supply `onReport` in JavaScript.

## Serve the output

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
```

Use immutable caching only for versioned URLs. Middleware selects the representation at the asset's original URL. CDN caches must forward `Available-Dictionary` and `Accept-Encoding`, respect the response's `Vary` fields, and preserve selected bytes and headers. Use HTTPS. Old and new assets must share an origin. When the page loads assets from a separate origin, configure CORS so both responses are readable.

`publicBase` is the external URL prefix of the **build root**. If an upstream router strips that prefix, use `requestBase: '/'` and keep `publicBase` at its external value. Supply cache, access and CORS policy at the host layer that serves public files. Keep user-specific responses outside the manifest. The Fetch API uses a Node-compatible filesystem.

| Import | Integration |
| --- | --- |
| `dictasset/node` | `const serve = await createNodeHandler(options)`; invoke `serve(req, res, next)` |
| `dictasset/express` | `app.use(await expressMiddleware(options))`, also suitable for Connect |
| `dictasset/fastify` | `await app.register(fastifyPlugin, options)` in the static route scope |
| `dictasset/koa` | `app.use(await koaMiddleware(options))` |
| `dictasset/hono` | `app.use('*', await honoMiddleware(options))` |
| `dictasset/h3`, `dictasset/h3-v2` | `app.use(await h3Middleware(options))` using the matching H3 major |
| `dictasset/hapi` | `await server.register({ plugin: hapiPlugin, options })` |
| `dictasset/nest` | `await installNestAssets(app, options)` before initializing Nest with Express or Fastify |
| `dictasset/elysia` | Register `await elysiaHandler(options)` as the GET and HEAD handler on the public asset route |
| `dictasset/fetch` | `const serve = await createFetchHandler(options)`; `await serve(request)` returns a Response or undefined for fallthrough |

The Go module uses the same manifest and has no third-party dependencies. Wrap the existing static handler with `assets.Handler(next)`. It accepts a directory or embedded `fs.FS`. [Go usage](packages/go/README.md)

## Inspect a variant or check a deployment

Pick a retained variant in `dictasset.json`. Set `VARIANT` to its file in the current release, `PREVIOUS_ASSET` to the original file whose SHA-256 matches its `dictionary` field, and `CURRENT_ASSET` to the current uncompressed asset. Use `compdict inspect` to decode the variant and check that it reproduces the current file. [compdict CLI reference](https://github.com/pmeenan/compdict/blob/main/docs/cli.md)

```sh
npx compdict@0.1.1 inspect "$VARIANT" --dictionary "$PREVIOUS_ASSET" --expect "$CURRENT_ASSET"
```

To check negotiation through your CDN, use the public URLs of the current and previous assets. Select the encoding of the retained variant (`dcb` in this example, or `dcz` for Zstandard).

```sh
npx compdict@0.1.1 validate "$CURRENT_URL" --dictionary "$PREVIOUS_URL" \
  --encoding dcb --expect "$CURRENT_ASSET"
```

## Release automation and verification

The included GitHub Action accepts previous build directories or extracts the web directory from historical container images. It verifies the native tools, runs the builder, and exposes the resulting manifest path. An unavailable historical image allows a seed-only release. Invalid history or failed decoding fails the build. [Action inputs and examples](docs/action.md)

With Go installed, run `pnpm install --frozen-lockfile` in the repository root. Use `pnpm fmt` to format JavaScript and TypeScript with Oxfmt and Go with gofmt. Run `pnpm fmt:check` to check formatting without writing files and `pnpm lint` to run Oxlint and `go vet`.

Install Bun for the bundler matrix, then run `pnpm check` and `pnpm test:package`. Install Chromium with `pnpm exec playwright install chromium` for `pnpm test:browser`. Run `go test -race -tags=interop ./...` from the Go module directory with Node and both codecs available.

CI checks two real releases, the packed npm consumer, framework routing, Go interoperability and Chromium negotiation. Publishing is manual. The npm package can be inspected with `pnpm build`. Go module releases use tags such as `packages/go/v0.1.0`, and action consumers may pin a reviewed commit.
