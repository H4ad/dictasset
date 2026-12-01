# Parcel

Install the reporter alongside Parcel 2 in the project that owns the browser build.

```sh
pnpm add -D dictasset @parcel/plugin
```

Create a local module named `dictionary-reporter.mjs` next to your Parcel configuration. The example reads `PREVIOUS_BUILD` from the build environment. Its value is the directory containing the previous deployment's manifest and uncompressed assets. [Choosing the previous build directory](bundlers.md#what-to-set-previous_build-to)

```js
import dictionaryReporter from 'dictasset/parcel'

const previous = process.env.PREVIOUS_BUILD

export default dictionaryReporter({ previous: previous ? [previous] : [] })
```

Register the module in `.parcelrc`. The `"..."` entry keeps Parcel's existing reporters.

```json
{
  "extends": "@parcel/config-default",
  "reporters": ["...", "./dictionary-reporter.mjs"]
}
```

Parcel resolves the relative module path from the config. The local module imports the adapter through dictasset's public export and supplies your release options. [Parcel plugin naming](https://parceljs.org/plugin-system/authoring-plugins/#naming) · [Local plugin modules](https://parceljs.org/features/plugins/#relative-file-paths)

Build your HTML entry so Parcel emits content-hashed browser bundles. For the first release, leave `PREVIOUS_BUILD` unset.

```sh
pnpm exec parcel build index.html --dist-dir dist
```

Deploy the output and retain a copy of that exact directory. On a later release, restore the copy outside the new build directory and point the reporter at it.

```sh
PREVIOUS_BUILD=/srv/releases/v1 pnpm exec parcel build index.html --dist-dir dist
```

Use a clean current output directory for each build. After Parcel writes the final bytes, the reporter finds the browser target directories in the bundle graph. Each gets a `dictasset.json` manifest and any eligible variants. Generation errors fail the build. If you have several browser targets with distinct histories, build each with its own previous directory. [Build options and filename rules](building.md)
