import { join } from 'node:path'
import { Parcel, createWorkerFarm } from '@parcel/core'

const project = process.argv[2]
const workerFarm = createWorkerFarm({ maxConcurrentWorkers: 1 })

try {
  const parcel = new Parcel({
    entries: join(project, 'index.html'),
    config: join(project, '.parcelrc'),
    targets: {
      web: { context: 'browser', distDir: join(project, 'dist'), sourceMap: false },
    },
    cacheDir: join(project, '.cache'),
    shouldDisableCache: true,
    shouldAutoInstall: false,
    mode: 'production',
    workerFarm,
  })

  await parcel.run()
} finally {
  await workerFarm.end()
}
