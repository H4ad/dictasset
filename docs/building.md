# Build a release

Run dictasset after your frontend build has finished minifying, naming and precompressing its public assets. It reads the exact bytes you plan to deploy. Use Node 22.14 or later. For builds that encode upgrades, install `zstd` 1.5+ for `dcz` and `brotli` 1.1+ with dictionary support for `dcb`, according to the encodings you select.

## First release

Install dictasset and point it at the completed build directory. These examples use a release archive under `/srv/releases`.

```sh
pnpm add dictasset
pnpm exec dictasset build --out /srv/releases/v1
```

The builder writes `dictasset.json` in the build root. On this first run, the manifest records which assets the server can advertise as dictionaries. The variant lists are empty and the builder needs no encoder. Deploy the directory and keep a copy of its manifest and original, uncompressed assets for the next build.

## Build an upgrade

Build the next frontend release in a separate directory. Supply each previously deployed build you'd like to support with its own `--previous` flag.

```sh
pnpm exec dictasset build --out /srv/releases/v2 --previous /srv/releases/v1 \
  --report /tmp/dictasset-v2.json
```

For each changed asset, dictasset looks for earlier versions in the same family whose registration matches the current URL and destination. For example, a visitor who loaded `editor-abcdefgh.js` can use those bytes as a dictionary for `editor-ABCDEFGH.js`. The builder decodes each retained variant with the original dictionary and compares the result byte for byte with the current asset.

The manifest lists each retained variant's path, encoding, byte size and dictionary SHA-256. The variant files sit beside the original asset. Deploy the whole output directory as a unit, then open a new server handler for it. See [Serve a release](serving.md).

Keep history directories separate from the current build, including its parents and children. If a prior release has a manifest, its registration determines which files qualify. A changed or missing registered file fails the build. For a legacy release without a manifest, dictasset infers which files qualified using the current naming and size rules. Use this only when those rules match the dictionaries the old server advertised.

## CLI and JavaScript options

| CLI flag | JavaScript option | Default | Effect |
| --- | --- | --- | --- |
| `--out` | `outDir` | Required | Directory containing the finished assets. |
| `--previous` | `previous` | Empty list | One prior release directory per flag, or an array in JavaScript. |
| `--encodings` | `encodings` | Both codecs | Comma-separated list such as `dcz,dcb`, or an array in JavaScript. |
| `--min-size` | `minSize` | `8192` | Minimum uncompressed bytes to advertise an asset as a future dictionary. A smaller current asset can still receive a variant. |
| `--min-savings` | `minSavings` | `0.1` | Fraction of the ordinary transfer size a variant must save. Accepts values between 0 and 1, inclusive. |
| `--concurrency` | `concurrency` | Up to 4 | Number of assets to encode in parallel. The default uses the smaller of 4 and the available CPU parallelism. |
| `--report` | `onReport` | Off | Write JSON to a file, or receive the report in a JavaScript callback. Put the file in an existing directory outside all release trees. |

The savings comparison includes the variant's framing bytes. The baseline is the smallest of the original file and its existing gzip or Brotli siblings. If neither sibling exists, the builder compares the original with an in-memory gzip estimate.

Use the JavaScript API when a release script already knows which builds to restore. It returns the same manifest it writes to disk.

```js
import { buildDictionaries } from 'dictasset'

const manifest = await buildDictionaries({
  outDir: '/srv/releases/v3',
  previous: ['/srv/releases/v2', '/srv/releases/v1'],
  onReport(report) {
    console.log('Bytes added to this release:', report.totalBytes)
  },
})
console.log('Assets in manifest:', manifest.assets.length)
```

The report separates registration decisions (such as `too-small` or `ambiguous-pattern`) from pairing decisions (such as `identical` or `no-matching-seed`). Its `variants` entries record each encoding attempt, its status, and the wire bytes compared with the baseline. `totalBytes` counts the manifest plus the variants actually written. To inspect a retained variant or check negotiation at the CDN, see [Verify a deployment](verification.md).

## Match custom filenames

The default rule recognizes nested paths ending in either a hyphen and an eight-character URL-safe hash, such as `assets/editor-AbC12_-3.js`, or a dot and 6 to 64 hexadecimal digits, such as `chunks/editor.713d82ab.css`. Both rules cover JavaScript (`.js`) and CSS.

If your build uses another convention, supply `identify` in JavaScript. The example below handles filenames such as `chunks/editor.release17.mjs`.

```js
import { buildDictionaries } from 'dictasset'

await buildDictionaries({
  outDir: '/srv/releases/v2',
  previous: ['/srv/releases/v1'],
  identify(path) {
    if (/^chunks\/editor\.release\d+\.mjs$/.test(path)) {
      return { family: 'editor-module', match: 'chunks/editor.release*.mjs', destination: 'script' }
    }
    return null
  },
})
```

`identify` receives paths relative to the build root and replaces the default naming rule. Return `null` to skip a file. Keep `family` stable across releases and set `destination` to `script` or `style`. The match must use URL-safe literal text and exactly one wildcard, and it must match the asset itself. Choose a stable prefix or suffix that singles out one file in the release. For instance, if a directory contains both `app-abcdefgh.js` and `app-menu-abcdefgh.js`, the pattern `app-*.js` is ambiguous and dictasset skips its registration.

To run the build automatically, see [Bundler integrations](bundlers.md) or [GitHub Action](action.md).
