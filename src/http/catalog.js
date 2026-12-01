import { open, realpath, stat } from 'node:fs/promises'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import { readManifest, validPath } from '../build/assets.js'

const magics = {
  dcz: Buffer.from([0x5e, 0x2a, 0x4d, 0x18, 32, 0, 0, 0]),
  dcb: Buffer.from([0xff, 0x44, 0x43, 0x42]),
}

function privatePathKey(name) {
  // Static fallbacks may use case-insensitive storage or Win32 filename rules.
  return name
    .toLowerCase()
    .split('/')
    .map(part => {
      const file = part.split(':', 1)[0]
      let end = file.length
      while (end > 0 && (file[end - 1] === '.' || file[end - 1] === ' ')) {
        end--
      }

      return file.slice(0, end)
    })
    .join('/')
}

function isReserved(name) {
  return (
    name === 'dictasset.json' ||
    name === '.dictasset' ||
    name.startsWith('.dictasset/') ||
    /\.(?:dcb|dcz)$/i.test(name)
  )
}

async function publicFile(root, name) {
  if (!validPath(name)) {
    throw new Error('Invalid artifact path')
  }

  try {
    const file = await realpath(resolve(root, name))
    const local = relative(root, file)
    if (!local || isAbsolute(local) || local === '..' || local.startsWith('..' + sep)) {
      return
    }

    const info = await stat(file)
    if (info.isFile()) {
      return {
        file,
        size: info.size,
        modified: info.mtime,
        mtimeMs: info.mtimeMs,
        ino: info.ino,
        dev: info.dev,
      }
    }
  } catch (error) {
    if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') {
      throw error
    }
  }
}

async function deltaFile(root, variant) {
  const { encoding, dictionary, path, size } = variant
  const file = await publicFile(root, path)
  if (!file || file.size !== size) {
    return
  }

  const prefix = Buffer.concat([magics[encoding], Buffer.from(dictionary, 'hex')])
  const handle = await open(file.file, 'r')
  try {
    const buffer = Buffer.alloc(prefix.length)
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0)
    if (bytesRead === prefix.length && buffer.equals(prefix)) {
      return { ...file, encoding, dictionary }
    }
  } finally {
    await handle.close()
  }
}

function advertisement(base, registration) {
  if (!registration) {
    return
  }

  const { match, destination } = registration
  const publicUrl = new URL('https://example.invalid')
  publicUrl.pathname = '/' + match.replaceAll('%', '%25')
  const literal = value => value.replace(/[\\*?+(){}:]/g, '\\$&')
  const pattern =
    literal(base) + publicUrl.pathname.slice(1).split('*').map(literal).join('*')
  const field = pattern.replace(/["\\]/g, '\\$&')
  return 'match="' + field + '", match-dest=("' + destination + '")'
}

function mountPath(value, name) {
  if (typeof value !== 'string' || !value.startsWith('/') || /[?#\\\s]/.test(value)) {
    throw new TypeError(name + ' must be an absolute URL pathname')
  }

  if (value === '/') {
    return '/'
  }

  const parts = value.replace(/\/$/, '').slice(1).split('/').map(decodeURIComponent)
  // oxlint-disable-next-line no-control-regex -- Reject ASCII controls in decoded URL segments.
  const invalidSegmentCharacter = /[/*?#\\\x00-\x1f\x7f]/
  if (
    parts.some(
      part =>
        !part || part === '.' || part === '..' || invalidSegmentCharacter.test(part),
    )
  ) {
    throw new TypeError('Invalid ' + name)
  }

  const url = new URL('https://example.invalid')
  url.pathname = value.endsWith('/') ? value : value + '/'
  return url.pathname
}

export async function loadCatalog({ root, publicBase = '/', requestBase = publicBase }) {
  const registrationBase = mountPath(publicBase, 'publicBase')
  const base = mountPath(requestBase, 'requestBase')
  const dir = await realpath(root)
  const manifest = await readManifest(dir)
  if (!manifest) {
    throw new Error('Missing dictasset.json')
  }

  const assets = new Map()
  const sidecars = new Set()
  for (const entry of manifest.assets) {
    const { path, sha256, registration, variants } = entry
    if (isReserved(path)) {
      throw new Error('Invalid public asset entry')
    }

    const identity = await publicFile(dir, path)
    if (!identity) {
      throw new Error('Missing or inaccessible public asset: ' + path)
    }

    const ordinary = [{ ...identity, encoding: 'identity' }]
    for (const [extension, encoding] of [
      ['br', 'br'],
      ['gz', 'gzip'],
    ]) {
      const name = path + '.' + extension
      sidecars.add(privatePathKey(name))
      const file = await publicFile(dir, name)
      if (file) {
        ordinary.push({ ...file, encoding })
      }
    }

    const deltas = []
    for (const variant of variants) {
      const file = await deltaFile(dir, variant)
      if (file) {
        deltas.push(file)
      }
    }

    assets.set(path, {
      path,
      sha256,
      ordinary,
      deltas,
      registration: advertisement(registrationBase, registration),
    })
  }

  function isPrivate(name) {
    const key = privatePathKey(name)
    return isReserved(key) || sidecars.has(key)
  }

  return { assets, isPrivate, base }
}
