import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { stat } from 'node:fs/promises'
import { gzip } from 'node:zlib'

const exec = promisify(execFile)
const gzipBytes = promisify(gzip)
const MiB = 2 ** 20
const magic = {
  dcz: Buffer.from('5e2a4d1820000000', 'hex'),
  dcb: Buffer.from('ff444342', 'hex'),
}

async function run(program, args, maxBuffer) {
  try {
    return (await exec(program, args, { encoding: 'buffer', maxBuffer })).stdout
  } catch (error) {
    if (error.code === 'ENOENT') {
      throw new Error('Install the ' + program + ' CLI to build dictionary variants', {
        cause: error,
      })
    }

    throw error
  }
}

export async function baseline(path, original) {
  const sizes = []

  for (const extension of ['gz', 'br']) {
    try {
      sizes.push((await stat(path + '.' + extension)).size)
    } catch (error) {
      if (error.code !== 'ENOENT') {
        throw error
      }
    }
  }

  if (!sizes.length) {
    sizes.push((await gzipBytes(original, { level: 9 })).length)
  }

  return Math.min(original.length, ...sizes)
}

function frameWindow(bytes) {
  if (bytes.length < 6 || bytes.readUInt32LE() !== 0xfd2fb528) {
    throw new Error('Invalid Zstandard frame')
  }

  const flags = bytes[4]

  if (!(flags & 32)) {
    const base = 2 ** (10 + (bytes[5] >> 3))
    return base + (base / 8) * (bytes[5] & 7)
  }

  const offset = 5 + [0, 1, 2, 4][flags & 3]

  switch (flags >> 6) {
    case 0:
      return bytes.readUInt8(offset)
    case 1:
      return bytes.readUInt16LE(offset) + 256
    case 2:
      return bytes.readUInt32LE(offset)
    default:
      return Number(bytes.readBigUInt64LE(offset))
  }
}

// Decode with the actual dictionary and compare every byte before publication.
export async function encode({
  encoding,
  target,
  source,
  dictionary,
  original,
  threshold,
}) {
  const zstd = encoding === 'dcz'
  const tool = zstd ? 'zstd' : 'brotli'
  const args = zstd
    ? ['-q', '-19', '--patch-from=' + source, '-c', target]
    : ['-q', '11', '-w', '24', '-D', source, '-c', target]
  const maxBuffer = Math.max(MiB, original.length * 2 + MiB)

  const body = await run(tool, args, maxBuffer)
  const wireBytes = magic[encoding].length + 32 + body.length

  if (zstd) {
    const dictionaryBytes = (await stat(source)).size
    const maxWindow = Math.min(
      128 * MiB,
      Math.max(8 * MiB, Math.floor(dictionaryBytes * 1.25)),
    )

    if (frameWindow(body) > maxWindow) {
      return { status: 'window-limit', wireBytes }
    }
  }

  if (wireBytes > threshold) {
    return { status: 'insufficient-savings', wireBytes }
  }

  const decoded = await new Promise((resolve, reject) => {
    const child = execFile(
      tool,
      ['-d', '-c', '-D', source],
      { encoding: 'buffer', maxBuffer },
      (error, stdout) => {
        if (error) {
          reject(error)
        } else {
          resolve(stdout)
        }
      },
    )

    child.stdin.on('error', error => {
      if (error.code !== 'EPIPE') {
        reject(error)
      }
    })
    child.stdin.end(body)
  })

  if (!decoded.equals(original)) {
    throw new Error('Dictionary decoding differs from target: ' + target)
  }

  const data = Buffer.concat([magic[encoding], Buffer.from(dictionary, 'hex'), body])
  return { status: 'written', wireBytes, data }
}
