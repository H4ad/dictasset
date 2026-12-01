# dictasset

In a Chromium test, a fresh browser downloaded 19,173 bytes of JavaScript. A returning browser downloaded 57 bytes and ran the same script. Only the version string had changed between releases. Both scripts contained the same 32 KiB payload.

| Browser requesting the new script | Content encoding | Response body | Bytes saved vs. gzip |
| --- | --- | ---: | ---: |
| First visit | gzip | 19,173 B | 0 |
| Returning with the previous script | Dictionary Brotli (`dcb`) | 57 B | 19,116 |
| Returning with the previous script | Dictionary Zstandard (`dcz`) | 74 B | 19,099 |

dictasset implements HTTP Compression Dictionary Transport for versioned JavaScript and CSS. On the first visit, the server advertises the asset as a dictionary. When the browser requests the next version at its new URL, it can identify the dictionary it retained. The server then sends a response compressed against those exact bytes. A browser without a matching dictionary gets the ordinary asset. [How the browser test works](docs/how-it-works.md) · [Protocol specification (RFC 9842)](https://www.rfc-editor.org/rfc/rfc9842.html)

## Build two releases with Vite

Install dictasset with `pnpm add dictasset` and add the plugin to your Vite config. To build variants locally, put the dictionary-capable Brotli and Zstandard command-line tools on your build machine. [Build prerequisites](docs/building.md)

```js
import { defineConfig } from 'vite'
import dictionaries from 'dictasset/vite'

const previous = process.env.PREVIOUS_BUILD

export default defineConfig({
  plugins: [dictionaries({ previous: previous ? [previous] : [] })],
})
```

Build your first release with `PREVIOUS_BUILD` unset. Keep a copy of the output you deploy, including the original assets and the generated manifest.

```sh
pnpm exec vite build
mkdir -p releases
cp -R dist releases/v1
```

After changing the app, run the next build against that snapshot.

```sh
PREVIOUS_BUILD=./releases/v1 pnpm exec vite build
```

The plugin keeps the ordinary assets in `dist` and adds a `.dcb` or `.dcz` file for each variant that meets the savings threshold. By default, each variant must save at least 10% against the ordinary transfer size. [How the builder compares sizes](docs/building.md#cli-and-javascript-options)

## Serve the release

Deploy the whole `dist` directory. Put a dictasset adapter ahead of your static handler on each release, including the first one, so browsers can register the original scripts. Serve over HTTPS. If you use a CDN, configure it to forward the dictionary negotiation headers and honor `Vary`. [JavaScript adapters](docs/serving.md) · [Go middleware](packages/go/README.md) · [Verify the deployed response](docs/verification.md)

## Guides

- Use dictasset with [another bundler](docs/bundlers.md).
- Run the [CLI or JavaScript builder](docs/building.md) after your existing build.
- Restore deployed assets and generate variants in [GitHub Actions](docs/action.md).
- Reproduce the browser comparison with the [Chromium upgrade test](docs/development.md#check-package-consumers-and-release-upgrades).
- Give a coding agent the [dictasset integration guide](skills/dictasset/SKILL.md).
