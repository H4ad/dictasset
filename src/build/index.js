import { mkdir, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { availableParallelism } from 'node:os'
import { dirname, isAbsolute, join, relative, sep } from 'node:path'
import { baseline, encode } from './codecs.js'
import {
  defaultIdentify,
  inventory,
  listFiles,
  matches,
  readManifest,
  readSeeds,
} from './assets.js'
import { finishReport } from './report.js'
import { withStaging } from './staging.js'

function nested(root, candidate) {
  const path = relative(root, candidate)
  return (
    path === '' || (path !== '..' && !path.startsWith('..' + sep) && !isAbsolute(path))
  )
}

async function pool(items, concurrency, task) {
  const iterator = items.values()
  let failed = false

  async function worker() {
    while (!failed) {
      const next = iterator.next()

      if (next.done) {
        return
      }

      try {
        await task(next.value)
      } catch (error) {
        failed = true
        throw error
      }
    }
  }

  const workers = Array.from({ length: Math.min(items.length, concurrency) }, worker)
  const results = await Promise.allSettled(workers)
  const failure = results.find(result => result.status === 'rejected')

  if (failure) {
    throw failure.reason
  }
}

async function groupSeeds(history, identify, minSize) {
  const families = new Map()

  for (const root of history) {
    for (const seed of await readSeeds(root, identify, minSize)) {
      if (!families.has(seed.family)) {
        families.set(seed.family, [])
      }

      families.get(seed.family).push({ ...seed, source: join(root, seed.path) })
    }
  }

  return families
}

function candidates(asset, families, destination, report) {
  const unique = new Map()
  const family = families.get(asset.family)

  if (!family) {
    report?.pairingSkips.push({ path: asset.path, reason: 'no-matching-seed' })
  }

  for (const seed of family ?? []) {
    if (asset.sha256 === seed.sha256) {
      report?.pairingSkips.push({
        path: asset.path,
        dictionary: seed.sha256,
        reason: 'identical',
      })
    } else if (
      seed.registration.destination !== destination ||
      !matches(seed.registration.match, asset.path)
    ) {
      report?.pairingSkips.push({
        path: asset.path,
        dictionary: seed.sha256,
        reason: 'outside-scope',
      })
    } else {
      unique.set(seed.sha256, seed)
    }
  }

  return [...unique.entries()]
    .sort(([left], [right]) => left.localeCompare(right, 'en'))
    .map(([, seed]) => seed)
}

/**
 * Generate a v1 manifest and verified dictionary variants in an exclusively
 * owned, unpackaged release directory. History directories are read-only.
 */
export async function buildDictionaries({
  outDir,
  previous = [],
  identify = defaultIdentify,
  onReport,
  minSize = 8192,
  minSavings = 0.1,
  encodings = ['dcz', 'dcb'],
  concurrency = Math.min(4, availableParallelism()),
}) {
  if (
    typeof identify !== 'function' ||
    (onReport !== undefined && typeof onReport !== 'function') ||
    !Number.isSafeInteger(minSize) ||
    minSize < 0 ||
    !Number.isFinite(minSavings) ||
    minSavings < 0 ||
    minSavings > 1 ||
    !Number.isSafeInteger(concurrency) ||
    concurrency < 1 ||
    !Array.isArray(previous) ||
    !Array.isArray(encodings) ||
    !encodings.length ||
    encodings.some(value => !['dcz', 'dcb'].includes(value))
  ) {
    throw new Error('Invalid dictionary build options')
  }

  const formats = [...new Set(encodings)].sort()
  const root = await realpath(outDir)
  const history = [...new Set(await Promise.all(previous.map(dir => realpath(dir))))]

  if (history.some(path => nested(root, path) || nested(path, root))) {
    throw new Error('Current and previous build paths must be separate directories')
  }

  return withStaging(root, async work => {
    const report = onReport && { registrationSkips: [], pairingSkips: [], variants: [] }
    const files = await listFiles(root)
    const oldManifest = await readManifest(root)
    const families = await groupSeeds(history, identify, minSize)

    const descriptions = new Map()
    const assets = await inventory(
      root,
      files,
      async path => {
        const description = await identify(path)

        if (description) {
          descriptions.set(path, description)
        }

        return description
      },
      minSize,
      report,
    )

    await pool(assets, concurrency, async asset => {
      const seeds = candidates(
        asset,
        families,
        descriptions.get(asset.path).destination,
        report,
      )

      if (!seeds.length) {
        return
      }

      const target = join(root, asset.path)
      const original = await readFile(target)
      const baselineBytes = await baseline(target, original)
      const threshold = baselineBytes * (1 - minSavings)

      for (const seed of seeds) {
        for (const encoding of formats) {
          const { status, wireBytes, data } = await encode({
            encoding,
            target,
            source: seed.source,
            dictionary: seed.sha256,
            original,
            threshold,
          })

          report?.variants.push({
            path: asset.path,
            dictionary: seed.sha256,
            encoding,
            status,
            wireBytes,
            baselineBytes,
            savingsBytes: baselineBytes - wireBytes,
          })

          if (!data) {
            continue
          }

          const path = asset.path + '.' + seed.sha256 + '.' + encoding
          const stagedPath = join(work, path)
          await mkdir(dirname(stagedPath), { recursive: true })
          await writeFile(stagedPath, data)
          asset.variants.push({
            encoding,
            dictionary: seed.sha256,
            path,
            size: data.length,
          })
        }
      }
    })

    const manifest = { version: 1, assets }
    const manifestText = JSON.stringify(manifest, null, 2) + '\n'
    await writeFile(join(work, 'dictasset.json'), manifestText)

    const published = new Set()

    for (const asset of assets) {
      for (const { path } of asset.variants) {
        await rename(join(work, path), join(root, path))
        published.add(path)
      }
    }

    await rename(join(work, 'dictasset.json'), join(root, 'dictasset.json'))

    // Remove only sidecars owned by our previous manifest. Legacy outputs and
    // any files left by another compressor stay under their producer's control.
    const regular = new Set(files)

    for (const asset of oldManifest?.assets ?? []) {
      for (const { path } of asset.variants) {
        if (!published.has(path) && regular.has(path)) {
          await rm(join(root, path), { force: true })
        }
      }
    }

    if (report) {
      await onReport(finishReport(report, manifestText))
    }

    return manifest
  })
}
