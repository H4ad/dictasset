# dictasset

dictasset implements Compression Dictionary Transport for versioned JavaScript and CSS. When you ship an update, a returning browser can use the file it already downloaded as a dictionary to decode a smaller response. [RFC 9842](https://www.rfc-editor.org/rfc/rfc9842.html)

## Build two releases with Vite

In your Vite app, run `pnpm add dictasset` and add the plugin to your Vite config. The first build needs no history. For the next build, point `PREVIOUS_BUILD` at a copy of the output you deployed. The default encoders require the `brotli` and `zstd` commands on the build machine. [Build requirements](docs/building.md)

```js
import { defineConfig } from 'vite'
import dictionaries from 'dictasset/vite'

const previous = process.env.PREVIOUS_BUILD

export default defineConfig({
  plugins: [dictionaries({ previous: previous ? [previous] : [] })],
})
```

Build v1 with `PREVIOUS_BUILD` unset. Save the output before Vite clears its build directory on the next run.

```sh
pnpm exec vite build
mkdir -p releases
cp -R dist releases/v1
```

For this example, we used PrismJS to highlight a JavaScript snippet and changed its greeting from `Hello` to `Welcome`. The change gave the bundle a new hashed filename. To try it in your app, change a line that ships in a bundle of at least 8 KiB, the default minimum size for a dictionary, then build v2.

```sh
PREVIOUS_BUILD=./releases/v1 pnpm exec vite build
```

Vite emitted a 20,164-byte script. The plugin kept both compressed versions. In the filenames below, `<v1-sha256>` stands for the digest of the v1 script, `index-BQaq-Ez8.js`.

```text
dist/
├── index.html
├── dictasset.json
└── assets/
    ├── index-T3kpMPag.js
    ├── index-T3kpMPag.js.<v1-sha256>.dcb
    └── index-T3kpMPag.js.<v1-sha256>.dcz
```

## What the browser downloads

Deploy the whole build and use a dictasset HTTP adapter in front of your static handler over HTTPS. On the first visit the adapter advertises eligible assets as dictionaries. When a browser requests the new script and identifies its v1 dictionary, the adapter can serve the matching compressed version at the new script's URL. [JavaScript adapters](docs/serving.md) · [Go middleware](packages/go/README.md)

For this one-word change, the build report compared the dictionary variants with a gzip baseline it computed in memory.

| Encoding of the v2 script | Body size | Bytes saved vs. gzip |
| --- | ---: | ---: |
| gzip (computed baseline) | 7,580 B | 0 B |
| Dictionary Brotli with v1 (`dcb`) | 58 B | 7,522 B |
| Dictionary Zstandard with v1 (`dcz`) | 76 B | 7,504 B |

## Guides

- Build with the [CLI or JavaScript API](docs/building.md), integrate another [bundler](docs/bundlers.md), or restore deployed assets in [GitHub Actions](docs/action.md).
- Follow an asset across releases, including what happens when a visitor skips one. [How dictasset works](docs/how-it-works.md)
- Check which response your CDN serves and decode it against the previous asset. [Verify a release](docs/verification.md)
- [Integrate with a coding agent](skills/dictasset/SKILL.md) or [develop and test dictasset](docs/development.md).
