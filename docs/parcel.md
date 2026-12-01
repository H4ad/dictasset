# Parcel

Install `dictasset` and `@parcel/plugin` alongside Parcel 2 in your build project. Add a local reporter module and register it in the project's Parcel configuration.

```js
// dictionary-reporter.mjs
import dictionaryReporter from 'dictasset/parcel'

export default dictionaryReporter({
  previous: JSON.parse(process.env.DICTIONARY_RELEASE_DIRS ?? '[]'),
})
```

```json
{
  "extends": "@parcel/config-default",
  "reporters": ["...", "./dictionary-reporter.mjs"]
}
```

Parcel resolves relative reporter modules from the configuration file. The small local module supplies release options and imports the adapter through the npm package's public export. Parcel requires community package names listed directly as reporters to begin with `parcel-reporter-`. [Parcel plugin naming](https://parceljs.org/plugin-system/authoring-plugins/#naming) and [local plugin modules](https://parceljs.org/features/plugins/#relative-file-paths).

Run your usual production build. On the build-success event, the reporter finds the browser target output directories in the bundle graph. It writes a manifest and eligible sidecars once per directory after Parcel has written the final bytes. Generation errors fail the build. Supply previous releases from the same browser target. If you have several independent targets with separate release histories, run their release builds separately. The first release can use an empty history to register dictionaries.
