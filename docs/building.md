# Build a release

Run the commands below from your frontend project's root. After your frontend build creates `dist/`, run `dictasset build ./dist`. The directory you pass is where dictasset reads the finished assets and writes its manifest and compressed variants.

Use Node 22.14 or later. To build upgrades with the default encodings, install the `brotli` CLI with dictionary support for `dcb` and the `zstd` CLI (1.5+) for `dcz`. Use Brotli 1.2.1 or later, or a distribution package with the decoder security fix backported. A first build with empty history needs neither encoder. [Brotli security release](https://github.com/google/brotli/releases/tag/v1.2.1)

## First release

Install dictasset and run your project's production build. This example assumes `pnpm run build` runs your frontend bundler.

```sh
pnpm add dictasset
pnpm run build
```

Before running dictasset, the finished frontend build might contain these files.

```text
dist/
├── index.html
└── assets/
    ├── editor-a1b2c3d4.js
    └── editor-a1b2c3d4.js.gz
```

The input is the finished, uncompressed JavaScript or CSS, with its deployed filename. In `editor-a1b2c3d4.js`, the bundler keeps the name `editor` across releases and changes the eight-character hash when the contents change. The builder scans subdirectories, so `assets/` is just an example. For other naming schemes, see [Match custom filenames](#match-custom-filenames).

If you also ship ordinary `.gz` or `.br` files, generate them first and keep them beside the original. Other public files such as `index.html` can stay in the same tree.

```sh
pnpm exec dictasset build ./dist
```

This adds `dist/dictasset.json`. A script such as `editor-a1b2c3d4.js` can register as a dictionary if it is at least 8192 bytes and its filename pattern matches just that file. Its variant list is empty on the first build.

Deploy `dist/` and keep the exact files you deployed. To save this first release locally, copy the whole directory to a new snapshot directory.

```sh
mkdir -p releases
cp -R dist releases/v1
```

## Build an upgrade

After changing your app, run `pnpm run build` again to produce a clean `dist/`. Just before the second dictasset build, the two inputs look like the example below.

```text
.
├── dist/                         current frontend build
│   ├── index.html
│   └── assets/
│       ├── editor-b2c3d4e5.js
│       └── editor-b2c3d4e5.js.gz
└── releases/v1/                  copy of the first deployment
    ├── dictasset.json
    ├── index.html
    └── assets/
        ├── editor-a1b2c3d4.js
        └── editor-a1b2c3d4.js.gz
```

Point `--previous` at the directory that contains the old manifest and original assets. Both builds have an `assets/editor-*.js` file, so dictasset can use the old script's bytes to compress the new script. To include more deployments, pass `--previous` once per snapshot.

```sh
mkdir -p reports
pnpm exec dictasset build ./dist --previous ./releases/v1 \
  --report ./reports/dictasset-build.json
```

If both encodings meet the savings threshold, the current build and report now look like this. In each variant filename, `<old-sha256>` stands for the full 64-character SHA-256 digest of the **old uncompressed script**.

```text
.
├── dist/                         deploy this whole directory
│   ├── dictasset.json
│   ├── index.html
│   └── assets/
│       ├── editor-b2c3d4e5.js
│       ├── editor-b2c3d4e5.js.gz
│       ├── editor-b2c3d4e5.js.<old-sha256>.dcb
│       └── editor-b2c3d4e5.js.<old-sha256>.dcz
└── reports/
    └── dictasset-build.json      optional build diagnostics
```

Each manifest entry gives the exact variant path, size, encoding and dictionary digest. The optional `reports/dictasset-build.json` explains what the builder kept or skipped. Deploy the whole `dist/` directory, including the original files, and open a new server handler for it. [Serve a release](serving.md)

The builder reads history in place. Keep each snapshot outside the current build and use a new snapshot directory for each release. A missing or changed registered asset fails verification. For older releases without a manifest, the builder applies the current naming and size rules to the historical files. Use that fallback only when those rules match what the old server advertised.

## CLI and JavaScript options

| CLI argument | JavaScript option | Default | Effect |
| --- | --- | --- | --- |
| `<directory>` or `--out <directory>` | `outDir` | Required | Existing frontend build directory. Supply it once. |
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
  outDir: './dist',
  previous: ['./releases/v1'],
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
  outDir: './dist',
  previous: ['./releases/v1'],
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
