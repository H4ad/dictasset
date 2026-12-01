import { resolve } from 'node:path'
import { Reporter } from '@parcel/plugin'
import { buildDictionaries } from '../build/index.js'

/** Write dictionaries after Parcel finishes its browser bundles on disk. */
export default function dictionaryReporter(options = {}) {
  return new Reporter({
    async report({ event, options: parcel }) {
      if (event.type !== 'buildSuccess' || parcel.mode !== 'production') {
        return
      }

      const directories = new Set()

      for (const bundle of event.bundleGraph.getBundles()) {
        if (bundle.env.isBrowser()) {
          directories.add(
            resolve(parcel.projectRoot, options.outDir ?? bundle.target.distDir),
          )
        }
      }

      for (const outDir of directories) {
        await buildDictionaries({ ...options, outDir })
      }
    },
  })
}
