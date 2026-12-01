# Bundler integrations

Add dictasset to the production browser build that writes your versioned assets. Place its plugin after any plugins that modify the asset bytes. Use one integration per release. If your framework moves or rewrites the browser files after bundling, run the CLI or GitHub Action on the final client directory in the release job and omit the bundler plugin. See [Build a release](building.md) and [GitHub Action](action.md).

## Vite

Install `dictasset` alongside Vite and add the plugin to the Vite configuration. This example works on the first release. On an upgrade, set `PREVIOUS_BUILD` to the restored directory for the last deployed client build.

```ts
import { defineConfig } from 'vite'
import dictionaries from 'dictasset/vite'

const previousBuild = process.env.PREVIOUS_BUILD

export default defineConfig({
  plugins: [dictionaries({ previous: previousBuild ? [previousBuild] : [] })],
})
```

Run your usual production build. Look for `dictasset.json` in Vite's client output. Its registration entries become available on the first release, and later releases can include variants for returning visitors. Vite's development server and SSR build do not need the manifest.

## Other bundlers

The bundler-specific imports below expose a default plugin factory. Pass the same `previous`, `identify`, encoding and savings options as the JavaScript builder. Most adapters discover the output directory from the bundler configuration. Use a stable asset name with a changing hash so the builder can pair releases. See [Build options and filename rules](building.md).

| Bundler | Import | Where to register it |
| --- | --- | --- |
| Rollup, Rolldown | `dictasset/rollup`, `dictasset/rolldown` | Put the plugin in `plugins` and write the bundle to disk with an output directory or file. |
| webpack, Rspack | `dictasset/webpack`, `dictasset/rspack` | Add it to the production browser compiler's `plugins` list. |
| Rsbuild | `dictasset/rsbuild` | Add it to `plugins`. It processes each web output environment after the build succeeds. |
| esbuild | `dictasset/esbuild` | Add it to a browser build's `plugins` with disk writes enabled. Set `outdir` or `outfile`. |
| Bun | `dictasset/bun` | Add it to a browser-targeted `Bun.build` with `outdir` on Bun 1.3 or later. |
| Farm | `dictasset/farm` | Add it to production browser `plugins`. Farm emits the generated manifest and variants with its other resources. |
| Parcel 2 | `dictasset/parcel` | Register a local reporter with Parcel and install `@parcel/plugin`. See [Parcel configuration](parcel.md). |

For example, in an existing webpack production config, choose a content-hashed output name and add the factory result to the plugins list.

```js
import dictionaries from 'dictasset/webpack'

export default {
  mode: 'production',
  target: 'web',
  output: { filename: '[name].[contenthash:8].js' },
  plugins: [dictionaries({ previous: ['/srv/releases/v1'] })],
}
```

Use an empty `previous` list until the first build is available. If you already select bundler factories through unplugin, `dictasset/unplugin` exports the underlying instance (for example, `plugin.rollup(options)`).
