import { build } from '@farmfe/core'

export function buildWithFarm({ root, entry, outDir, filename, plugin }) {
  return build({
    root,
    compilation: {
      mode: 'production',
      input: { app: entry },
      output: {
        path: outDir,
        entryFilename: filename,
        targetEnv: 'browser-esnext',
      },
      persistentCache: false,
    },
    plugins: [plugin],
  })
}
