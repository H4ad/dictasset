import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { lstat, readdir, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'

const SHA256 = /^[a-f0-9]{64}$/
const SAFE_PATH = /^[a-zA-Z0-9._~!$&'()+,;=@/-]+$/
const CODECS = ['dcb', 'dcz']

export function validPath(path) {
  return (
    typeof path === 'string' &&
    SAFE_PATH.test(path) &&
    path
      .split('/')
      .every(segment => segment !== '' && segment !== '.' && segment !== '..')
  )
}

export function matches(pattern, path) {
  const [prefix, suffix] = pattern.split('*')
  return (
    path.length >= prefix.length + suffix.length &&
    path.startsWith(prefix) &&
    path.endsWith(suffix)
  )
}

function assertRegistration(registration, path) {
  const { match, destination } = registration ?? {}

  if (
    typeof match !== 'string' ||
    match.split('*').length !== 2 ||
    !validPath(match.replace('*', 'x')) ||
    !matches(match, path) ||
    !['script', 'style'].includes(destination)
  ) {
    throw new Error('Invalid dictionary registration for path ' + path)
  }
}

export function defaultIdentify(path) {
  // Vite hashes can themselves contain a hyphen. Webpack commonly uses a dot
  // and a hexadecimal contenthash of a configurable length.
  const vite = /^(.+)-([a-zA-Z0-9_-]{8})\.(js|css)$/.exec(path)
  const webpack = /^(.+)\.([a-fA-F0-9]{6,64})\.(js|css)$/.exec(path)
  const parsed = vite ?? webpack

  if (!parsed) {
    return null
  }

  const [, name, , ext] = parsed
  return {
    family: name + '.' + ext,
    match: name + (vite ? '-*.' : '.*.') + ext,
    destination: ext === 'css' ? 'style' : 'script',
  }
}

export async function listFiles(root, directory = '') {
  const entries = await readdir(join(root, directory), { withFileTypes: true })
  const result = []

  for (const entry of entries) {
    const path = directory ? directory + '/' + entry.name : entry.name

    if (
      entry.name === 'dictasset.json' ||
      entry.name === '.dictasset' ||
      entry.name === '.git'
    ) {
      continue
    }

    if (entry.isDirectory()) {
      result.push(...(await listFiles(root, path)))
    } else if (entry.isFile()) {
      result.push(path)
    }
  }

  return result.sort()
}

export async function digest(path) {
  const hash = createHash('sha256')

  for await (const bytes of createReadStream(path)) {
    hash.update(bytes)
  }

  return hash.digest('hex')
}

// Files are in lexical order. Only the contiguous prefix range can match.
function uniqueMatch(files, pattern) {
  const [prefix, suffix] = pattern.split('*')
  let low = 0
  let high = files.length

  while (low < high) {
    const middle = Math.floor((low + high) / 2)

    if (files[middle] < prefix) {
      low = middle + 1
    } else {
      high = middle
    }
  }

  let count = 0

  for (
    let index = low;
    index < files.length && files[index].startsWith(prefix);
    index++
  ) {
    const path = files[index]

    if (path.length >= prefix.length + suffix.length && path.endsWith(suffix)) {
      count++
    }

    if (count > 1) {
      return false
    }
  }

  return count === 1
}

export async function inventory(root, files, identify, minSize, report) {
  const assets = []

  for (const path of files) {
    if (/\.(?:dcb|dcz|br|gz)$/.test(path)) {
      continue
    }

    const description = await identify(path)

    if (description == null) {
      if (report && /\.(?:[cm]?js|css)$/i.test(path)) {
        report.registrationSkips.push({ path, reason: 'unrecognized-name' })
      }

      continue
    }

    if (!validPath(path)) {
      throw new Error('Unsupported asset path: ' + path)
    }

    const { family, match, destination } = description

    if (typeof family !== 'string' || !family) {
      throw new Error('Invalid family for ' + path)
    }

    const registration = { match, destination }
    assertRegistration(registration, path)

    const fullPath = join(root, path)
    const info = await stat(fullPath)
    const asset = { path, family, sha256: await digest(fullPath), variants: [] }

    if (info.size < minSize) {
      report?.registrationSkips.push({ path, reason: 'too-small' })
    } else if (!uniqueMatch(files, match)) {
      report?.registrationSkips.push({ path, reason: 'ambiguous-pattern' })
    } else {
      asset.registration = registration
    }

    assets.push(asset)
  }

  return assets
}

export async function readManifest(root) {
  try {
    const path = join(root, 'dictasset.json')

    if (!(await lstat(path)).isFile()) {
      throw new Error('Expected a regular dictasset.json file')
    }

    const manifest = JSON.parse(await readFile(path, 'utf8'))
    validateManifest(manifest)

    return manifest
  } catch (error) {
    if (error.code === 'ENOENT') {
      return null
    }

    throw error
  }
}

function validateManifest(manifest) {
  if (manifest?.version !== 1 || !Array.isArray(manifest.assets)) {
    throw new Error('Invalid dictasset manifest')
  }

  const paths = new Set()

  for (const asset of manifest.assets) {
    if (
      !validPath(asset?.path) ||
      paths.has(asset.path) ||
      typeof asset.sha256 !== 'string' ||
      !SHA256.test(asset.sha256) ||
      typeof asset.family !== 'string' ||
      !asset.family.length ||
      !Array.isArray(asset.variants)
    ) {
      throw new Error('Invalid asset path, family, SHA-256, or variants')
    }

    paths.add(asset.path)

    if (asset.registration !== undefined) {
      assertRegistration(asset.registration, asset.path)
    }

    const variantPaths = new Set()

    for (const variant of asset.variants) {
      if (
        !CODECS.includes(variant?.encoding) ||
        typeof variant.dictionary !== 'string' ||
        !SHA256.test(variant.dictionary) ||
        variant.path !== asset.path + '.' + variant.dictionary + '.' + variant.encoding ||
        !Number.isSafeInteger(variant.size) ||
        variant.size <= 0 ||
        variantPaths.has(variant.path)
      ) {
        throw new Error('Invalid variant for ' + asset.path)
      }

      variantPaths.add(variant.path)
    }
  }
}

export async function readSeeds(root, identify, minSize) {
  const files = await listFiles(root)
  const manifest = await readManifest(root)

  if (manifest === null) {
    const assets = await inventory(root, files, identify, minSize)
    return assets.filter(asset => asset.registration)
  }

  const eligible = manifest.assets.filter(asset => asset.registration)
  const regular = new Set(files)

  for (const asset of eligible) {
    if (!regular.has(asset.path)) {
      throw new Error('Missing regular dictionary file: ' + asset.path)
    }

    if (!uniqueMatch(files, asset.registration.match)) {
      throw new Error('Ambiguous historical registration for ' + asset.path)
    }

    if (asset.sha256 !== (await digest(join(root, asset.path)))) {
      throw new Error('Historical dictionary SHA-256 differs for ' + asset.path)
    }
  }

  return eligible
}
