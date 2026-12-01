# dictasset

dictasset implements Compression Dictionary Transport for versioned JavaScript and CSS. It uses assets from your last deployment as compression dictionaries for the next release, so returning browsers can download smaller updates. [RFC 9842](https://www.rfc-editor.org/rfc/rfc9842.html)

## Build and serve

**Build.** Run the CLI after your frontend build, or use an integration for Vite, Rollup, Rolldown, webpack, Rspack, Rsbuild, esbuild, Bun, Farm, or Parcel. The first build writes a manifest. On the next release, point dictasset at a saved copy of the previous deployment. It keeps the new JS and CSS files and writes compressed variants alongside them when they meet the savings threshold. [CLI guide](docs/building.md) · [Bundler integrations](docs/bundlers.md)

**Serve.** Deploy the whole build directory. On a first visit, the adapter serves the ordinary asset and advertises it as a dictionary. When a returning browser offers that dictionary, the adapter can send a smaller variant at the new asset’s URL. Adapters are available for Node HTTP, Fetch, Express, Connect, Fastify, Koa, Hono, H3 (v1 and v2), Hapi, NestJS, Elysia, and Go’s `net/http`. [JavaScript adapters](docs/serving.md) · [Go middleware](packages/go/README.md)

For example, this Node server serves the versioned assets listed in the manifest. Route asset requests to it through your HTTPS frontend.

```js
import { createServer } from 'node:http'
import { createNodeHandler } from 'dictasset/node'

const assets = await createNodeHandler({
  root: 'dist',
  headers: { 'cache-control': 'public, max-age=31536000, immutable' },
})

createServer(assets).listen(3000)
```

### Build with the CLI

Start in a frontend project whose production build writes hashed assets to `dist`. The CLI needs Node 22.14 or later. For upgrades with both default encodings, install the Brotli CLI (1.1+ with dictionary support) and Zstandard CLI (1.5+) on the build machine. [Build requirements](docs/building.md)

```sh
pnpm add dictasset
pnpm run build
pnpm exec dictasset build ./dist
```

The first run writes a manifest. Deploy the whole output using a dictasset HTTP adapter so browsers can register eligible scripts and styles as dictionaries. Keep a snapshot of the exact build you deployed.

```sh
mkdir -p releases
cp -R dist releases/v1
```

On the next release, run your build as usual and point dictasset at that snapshot. Request the optional report to see how many bytes each variant saves.

```sh
pnpm run build
mkdir -p reports
pnpm exec dictasset build ./dist --previous ./releases/v1 \
  --report ./reports/upgrade.json
```

### Build with Vite

For a Vite app, add the plugin to your existing Vite config. It runs the dictionary build after Vite writes the production assets, so you can skip the separate CLI step.

```js
import { defineConfig } from 'vite'
import dictionaries from 'dictasset/vite'

const previous = process.env.PREVIOUS_BUILD

export default defineConfig({
  plugins: [dictionaries({ previous: previous ? [previous] : [] })],
})
```

Build v1 with `PREVIOUS_BUILD` unset and save the deployed output as shown above. After changing the app, point the next build at that snapshot.

```sh
PREVIOUS_BUILD=./releases/v1 pnpm exec vite build
```

The plugin writes the same manifest and variant files shown below. [Bundler guide](docs/bundlers.md#vite)

## Read the result

In this example, a catalog script contains 2,048 item labels. The second release changes one string from “Search” to “Search catalog”. The frontend build emits the script and its gzip copy. dictasset adds the manifest and two variants. Here `<v1-sha256>` stands for the digest of the original v1 script.

```text
dist/
├── dictasset.json
└── assets/
    ├── catalog-711fc750.js
    ├── catalog-711fc750.js.gz
    ├── catalog-711fc750.js.<v1-sha256>.dcb
    └── catalog-711fc750.js.<v1-sha256>.dcz
```

The build report gives these sizes for the updated script, including dictionary framing.

| Response body | Bytes | Bytes saved vs. gzip |
| --- | ---: | ---: |
| Ordinary gzip | 4,574 | 0 |
| Dictionary Brotli (`dcb`) | 58 | 4,516 |
| Dictionary Zstandard (`dcz`) | 74 | 4,500 |

To read the same figures from your report, print the encoding, ordinary baseline, encoded size and bytes saved for each variant the CLI wrote.

```sh
jq -r '.variants[] | select(.status == "written") |
  [.encoding, .baselineBytes, .wireBytes, .savingsBytes] | @tsv' reports/upgrade.json
```

Deploy the updated directory and open it with the JavaScript adapter or Go middleware for your server. Both visitors request the same v2 script URL over HTTPS. A browser that offers the matching v1 dictionary can receive one of the smaller bodies. A fresh browser that accepts gzip can receive the gzip copy. [JavaScript adapters and CDN setup](docs/serving.md) · [Go middleware](packages/go/README.md)

## Guides

- [Build options and filename matching](docs/building.md)
- [Vite and other bundler plugins](docs/bundlers.md)
- [Restore previous builds in GitHub Actions](docs/action.md)
- [Follow an upgrade in the browser](docs/how-it-works.md)
- [Verify a deployed release](docs/verification.md)
- [Develop and test dictasset](docs/development.md) · [Agent skill](skills/dictasset/SKILL.md)
