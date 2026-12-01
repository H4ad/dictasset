# dictasset

dictasset implements Compression Dictionary Transport for versioned JavaScript and CSS. It uses assets from your last deployment as compression dictionaries for the next release, so returning browsers can download smaller updates. [RFC 9842](https://www.rfc-editor.org/rfc/rfc9842.html)

[Build](#build) with the CLI or a bundler plugin, then [serve](#serve) the release with a JavaScript adapter or Go middleware.

## Build

Run the CLI after your frontend build, or use an integration for Vite, Rollup, Rolldown, webpack, Rspack, Rsbuild, esbuild, Bun, Farm, or Parcel. The first build writes a manifest. On the next release, point dictasset at a saved copy of the previous deployment. It keeps the new JS and CSS files and writes compressed variants alongside them when they meet the savings threshold. [CLI guide](docs/building.md) · [Bundler integrations](docs/bundlers.md)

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

### Build output and savings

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

## Serve

Deploy the entire build directory behind HTTPS. On the first visit the adapter serves the ordinary asset and advertises it as a dictionary. When a browser returns with that dictionary, it can receive a smaller response at the new asset’s URL.

Use Node HTTP, Fetch, Express, Connect, Fastify, Koa, Hono, H3 (v1 and v2), Hapi, NestJS, Elysia, or Go’s `net/http`. Both examples below serve versioned assets at the site root. Your application can handle HTML and other routes separately. [JavaScript adapters](docs/serving.md) · [Go middleware](packages/go/README.md)

### Serve with Express

Register the middleware before your application routes. It reads the manifest at startup and passes requests for unlisted URLs to the next handler.

```js
import express from 'express'
import { expressMiddleware } from 'dictasset/express'

const app = express()
const assets = await expressMiddleware({
  root: 'dist',
  headers: { 'cache-control': 'public, max-age=31536000, immutable' },
})

app.use(assets)
app.listen(3000)
```

### Serve with Go

Open the same build with Go 1.22 or later. Pass your existing HTTP handler to `assets.Handler` to handle other routes, or use `nil` for a standalone asset server that returns 404 on a miss.

```go
package main

import (
	"log"
	"net/http"
	"os"

	"github.com/H4ad/dictasset/packages/go"
)

func main() {
	assets, err := dictasset.Open(os.DirFS("dist"), dictasset.Options{})
	if err != nil {
		log.Fatal(err)
	}

	log.Fatal(http.ListenAndServe(":8080", assets.Handler(nil)))
}
```

Set the cache lifetime for versioned assets in your Go middleware or CDN so browsers can reuse them across deployments. [Caching and negotiation](docs/serving.md#negotiation-and-caching)

## Guides

- [Build options and filename matching](docs/building.md)
- [Vite and other bundler plugins](docs/bundlers.md)
- [Restore previous builds in GitHub Actions](docs/action.md)
- [Follow an upgrade in the browser](docs/how-it-works.md)
- [Verify a deployed release](docs/verification.md)
- [Develop and test dictasset](docs/development.md) · [Agent skill](skills/dictasset/SKILL.md)
