# Bundler integrations

Install `dictasset` in the project that builds your frontend (`pnpm add -D dictasset` for a build-only dependency). Use one plugin for the production browser build and place it after plugins that change the emitted bytes. If a framework rewrites assets after the bundler finishes, run dictasset against the finished directory in your release job. [CLI and build options](building.md) · [GitHub Action](action.md)

[Vite](#vite) · [Rollup](#rollup) · [Rolldown](#rolldown) · [webpack](#webpack) · [Rspack](#rspack) · [Rsbuild](#rsbuild) · [esbuild](#esbuild) · [Bun](#bun) · [Farm](#farm) · [Parcel](#parcel) · [unplugin](#unplugin)

## What to set `PREVIOUS_BUILD` to

`PREVIOUS_BUILD` is an optional environment variable used by the example bundler configs. Set it to the path on the build machine where you unpacked the **previously deployed frontend build**. For example, if the old manifest is `./releases/v1/dictasset.json`, use `./releases/v1`. That directory should also contain the original, uncompressed JS and CSS files at their deployed paths. dictasset reads those bytes to compress the new release.

On the **first release**, leave the variable unset. The config passes `previous: []`, and the build creates a manifest that lets browsers register eligible assets. Keep a copy of the output you deploy. On the **next release**, restore that copy outside the new output directory and set the variable when you run the build.

```sh
PREVIOUS_BUILD=./releases/v1 pnpm exec vite build
```

Your bundler config chooses the variable name. The examples read `process.env.PREVIOUS_BUILD` and pass the directory to dictasset through its `previous` option. You can also pass a path directly or supply several directories in that array. The CLI accepts `--previous`, and the GitHub Action accepts a `previous` input. [Build options](building.md) · [Restoring history in GitHub Actions](action.md)

Build each new release into a clean output directory so old hashed files cannot make a registration pattern ambiguous.

## Vite

In your Vite config, add the plugin to the top-level `plugins` array. Vite's default hashed client filenames already match dictasset's naming rules.

```ts
import { defineConfig } from 'vite'
import dictionaries from 'dictasset/vite'

const previous = process.env.PREVIOUS_BUILD

export default defineConfig({
  plugins: [dictionaries({ previous: previous ? [previous] : [] })],
})
```

Run `pnpm exec vite build`. The plugin runs on the client build and writes the manifest in Vite's output directory, normally `dist`. If you already use the [Vite GitHub Actions example](../README.md#build-a-vite-site-with-github-actions), the action performs this step.

## Rollup

In `rollup.config.mjs`, give both entry and lazy-loaded chunks stable names with a changing hash.

```js
import dictionaries from 'dictasset/rollup'

const previous = process.env.PREVIOUS_BUILD

export default {
  input: 'src/main.js',
  output: {
    dir: 'dist',
    format: 'es',
    entryFileNames: '[name]-[hash:8].js',
    chunkFileNames: '[name]-[hash:8].js',
  },
  plugins: [dictionaries({ previous: previous ? [previous] : [] })],
}
```

Run `pnpm exec rollup -c rollup.config.mjs`. In a JavaScript build, await `bundle.write(output)`. dictasset waits for earlier `writeBundle` hooks to finish before hashing the files. If another plugin uses `order: 'post'` to rewrite files, place it before dictasset.

## Rolldown

Use the Rolldown entry in `rolldown.config.mjs`. The plugin discovers the release directory from `output.dir`, or uses the parent directory of `output.file` for a single-file bundle.

```js
import { defineConfig } from 'rolldown'
import dictionaries from 'dictasset/rolldown'

const previous = process.env.PREVIOUS_BUILD

export default defineConfig({
  input: 'src/main.js',
  output: {
    dir: 'dist',
    format: 'esm',
    entryFileNames: '[name]-[hash:8].js',
    chunkFileNames: '[name]-[hash:8].js',
  },
  plugins: [dictionaries({ previous: previous ? [previous] : [] })],
})
```

Run `pnpm exec rolldown -c rolldown.config.mjs` to build the release on disk.

## webpack

In `webpack.config.mjs`, register the plugin on the production web compiler. The entry and async chunks below receive a dot-separated hex content hash.

```js
import { resolve } from 'node:path'
import dictionaries from 'dictasset/webpack'

const previous = process.env.PREVIOUS_BUILD

export default {
  mode: 'production',
  target: 'web',
  entry: { app: './src/main.js' },
  output: {
    path: resolve('dist'),
    filename: '[name].[contenthash:8].js',
    chunkFilename: '[name].[contenthash:8].js',
    clean: true,
  },
  plugins: [dictionaries({ previous: previous ? [previous] : [] })],
}
```

Run `pnpm exec webpack --config webpack.config.mjs` with webpack-cli installed. In a multi-compiler project, put the plugin in the config for the browser assets.

## Rspack

Add the Rspack plugin to `rspack.config.mjs`. It reads the compiler's output path after Rspack emits the files.

```js
import { resolve } from 'node:path'
import dictionaries from 'dictasset/rspack'

const previous = process.env.PREVIOUS_BUILD

export default {
  mode: 'production',
  target: 'web',
  entry: { app: './src/main.js' },
  output: {
    path: resolve('dist'),
    filename: '[name].[contenthash:8].js',
    chunkFilename: '[name].[contenthash:8].js',
    clean: true,
  },
  plugins: [dictionaries({ previous: previous ? [previous] : [] })],
}
```

Run `pnpm exec rspack build --config rspack.config.mjs` with `@rspack/cli` installed.

## Rsbuild

In `rsbuild.config.ts`, use the Rsbuild plugin at the top level. The plugin visits each web environment's distribution directory after the build succeeds.

```ts
import { defineConfig } from '@rsbuild/core'
import dictionaries from 'dictasset/rsbuild'

const previous = process.env.PREVIOUS_BUILD

export default defineConfig({
  source: { entry: { app: './src/main.js' } },
  output: {
    target: 'web',
    distPath: { root: 'dist' },
    filename: { js: '[name].[contenthash:8].js' },
  },
  plugins: [dictionaries({ previous: previous ? [previous] : [] })],
})
```

Run `pnpm exec rsbuild build`. Restore history for the same web environment you plan to deploy.

## esbuild

Use esbuild's JavaScript API so it can load the plugin. Set the output directory and enable disk writes in your build script, here named `build.mjs`.

```js
import { build } from 'esbuild'
import dictionaries from 'dictasset/esbuild'

const previous = process.env.PREVIOUS_BUILD

await build({
  entryPoints: ['src/main.js'],
  bundle: true,
  platform: 'browser',
  format: 'esm',
  splitting: true,
  outdir: 'dist',
  entryNames: '[name]-[hash]',
  chunkNames: '[name]-[hash]',
  write: true,
  plugins: [dictionaries({ previous: previous ? [previous] : [] })],
})
```

Run `node build.mjs`. The plugin writes the manifest after a successful build. For a single-file build, remove `splitting`, `entryNames` and `chunkNames`, then replace `outdir` with an `outfile` such as `dist/app-12345678.js`.

## Bun

Use the plugin with the `Bun.build` API in Bun 1.3 or later. Save this browser build as `build.mjs`.

```js
import dictionaries from 'dictasset/bun'

const previous = process.env.PREVIOUS_BUILD

const result = await Bun.build({
  entrypoints: ['./src/main.js'],
  target: 'browser',
  outdir: './dist',
  naming: '[name]-[hash].[ext]',
  plugins: [dictionaries({ previous: previous ? [previous] : [] })],
})
if (!result.success) throw new AggregateError(result.logs, 'Browser build failed')
```

Run `bun run build.mjs`. Deploy the whole output directory, including the files dictasset writes when Bun finishes.

## Farm

Farm's adapter adds the manifest and variants to its final resource map. This release script uses a content hash in the entry filename and disables the persistent compilation cache so the release processes the current resources and history.

```js
import { build } from '@farmfe/core'
import dictionaries from 'dictasset/farm'

const previous = process.env.PREVIOUS_BUILD

await build({
  compilation: {
    input: { app: './src/main.js' },
    output: {
      path: 'dist',
      targetEnv: 'browser-esnext',
      entryFilename: '[entryName].[hash].js',
    },
    persistentCache: false,
  },
  plugins: [dictionaries({ previous: previous ? [previous] : [] })],
})
```

Save as `build.mjs` and run `node build.mjs`. Package the resources Farm writes to `dist`.

## Parcel

Parcel loads dictasset as a local reporter module. Add the module to the `reporters` list in your Parcel config, then run your usual production build. The [Parcel setup](parcel.md) includes the reporter, its configuration, and the first-build and upgrade commands.

## unplugin

If your build tooling already selects plugins through unplugin, the default export from `dictasset/unplugin` exposes the underlying factories. For example, this Rollup config uses its `rollup` factory directly.

```js
import dictionaries from 'dictasset/unplugin'

const previous = process.env.PREVIOUS_BUILD

export default {
  input: 'src/main.js',
  output: { dir: 'dist', format: 'es', entryFileNames: '[name]-[hash:8].js' },
  plugins: [dictionaries.rollup({ previous: previous ? [previous] : [] })],
}
```

Save as `rollup.config.mjs` and run `pnpm exec rollup -c rollup.config.mjs`. The options and output match the bundler-specific import.
