import { open } from 'node:fs/promises'
import { extname } from 'node:path'
import { Readable } from 'node:stream'
import { emptyNegotiationResponse } from './headers.js'
import { isInternal, loadCatalog } from './catalog.js'
import { allowsDictionary, mergeVary, representations } from './negotiation.js'

const types = {
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.wasm': 'application/wasm',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml',
  '.map': 'application/json',
}

function matches(header, etag, weak) {
  return header.split(',').some(part => {
    const value = part.trim()
    if (value === '*') {
      return true
    }

    if (!weak) {
      return !etag.startsWith('W/') && value === etag
    }

    return value.replace(/^W\//, '') === etag.replace(/^W\//, '')
  })
}

function conditionalStatus(headers, etag, modified) {
  if (headers.has('if-match')) {
    if (!matches(headers.get('if-match'), etag, false)) {
      return 412
    }
  } else if (Date.parse(headers.get('if-unmodified-since')) < modified) {
    return 412
  }

  if (headers.has('if-none-match')) {
    if (matches(headers.get('if-none-match'), etag, true)) {
      return 304
    }
  } else if (Date.parse(headers.get('if-modified-since')) >= modified) {
    return 304
  }
}

function byteRange(headers, size, etag, modified) {
  const condition = headers.get('if-range')
  if (condition && condition !== etag && !(Date.parse(condition) >= modified)) {
    return
  }

  const match = /^bytes=(\d*)-(\d*)$/i.exec(headers.get('range') || '')
  if (!match || (!match[1] && !match[2])) {
    return
  }

  const [, firstByte, lastByte] = match
  const start = firstByte ? Number(firstByte) : Math.max(0, size - Number(lastByte))
  const end = firstByte && lastByte ? Math.min(size - 1, Number(lastByte)) : size - 1
  if (start > end || start >= size) {
    return { unsatisfied: true }
  }

  return { start, end }
}

function requestPath(pathname, base) {
  const parts = pathname
    .slice(base.length)
    .split('/')
    .map(part => decodeURIComponent(part))
  if (parts.some(part => part === '..' || part === '.' || /[/\\\0]/.test(part))) {
    throw new Error('Invalid path')
  }

  return parts.filter(Boolean).join('/')
}

async function serve(asset, file, handle, method, request, headers) {
  const identity = file.encoding === 'identity'
  const dictionarySuffix = file.dictionary ? `-${file.dictionary}` : ''
  const etag = identity
    ? `"${asset.sha256}"`
    : `W/"${asset.sha256}-${file.encoding}${dictionarySuffix}"`
  const modified = Math.floor(file.modified.getTime() / 1000) * 1000

  headers.set('etag', etag)
  headers.set('last-modified', new Date(modified).toUTCString())
  if (!headers.has('content-type')) {
    headers.set(
      'content-type',
      types[extname(asset.path).toLowerCase()] || 'application/octet-stream',
    )
  }

  headers.delete('content-range')
  headers.delete('content-encoding')
  headers.delete('content-length')
  headers.delete('use-as-dictionary')
  if (!identity) {
    headers.set('content-encoding', file.encoding)
  }

  const conditional = conditionalStatus(request, etag, modified)
  if (conditional) {
    await handle.close()
    if (conditional === 304 && asset.registration && allowsDictionary(request, headers)) {
      headers.set('use-as-dictionary', asset.registration)
    }

    if (conditional === 412) {
      headers.delete('content-encoding')
    }

    return new Response(null, { status: conditional, headers })
  }

  const range = identity ? byteRange(request, file.size, etag, modified) : undefined
  if (range?.unsatisfied) {
    await handle.close()
    headers.set('content-range', `bytes */${file.size}`)
    return new Response(null, { status: 416, headers })
  }

  if (range) {
    headers.set('content-range', `bytes ${range.start}-${range.end}/${file.size}`)
  } else if (asset.registration && allowsDictionary(request, headers)) {
    headers.set('use-as-dictionary', asset.registration)
  }

  if (identity) {
    headers.set('accept-ranges', 'bytes')
  }

  headers.set('content-length', String(range ? range.end - range.start + 1 : file.size))

  let body = null
  if (method === 'HEAD') {
    await handle.close()
  } else {
    body = Readable.toWeb(handle.createReadStream(range))
  }

  return new Response(body, { status: range ? 206 : 200, headers })
}

export async function createResolver(options) {
  const { assets, internal, base } = await loadCatalog(options)
  return async (url, method, request, existingHeaders, caseSensitiveMount = true) => {
    let name
    let matchesMount
    try {
      const pathname = new URL(url).pathname
      const prefix = pathname.slice(0, base.length)
      matchesMount = prefix === base
      if (
        !matchesMount &&
        (caseSensitiveMount || prefix.toLowerCase() !== base.toLowerCase())
      ) {
        return
      }

      name = requestPath(pathname, base)
    } catch {
      return new Response(null, { status: 400 })
    }

    if (internal.has(name) || isInternal(name)) {
      return new Response(null, { status: 404 })
    }

    // Only private files need interception through a differently cased mount.
    if (!matchesMount || (method !== 'GET' && method !== 'HEAD')) {
      return
    }

    const asset = assets.get(name)
    if (!asset) {
      return
    }

    if (method === 'HEAD' && request.has('range')) {
      request = new Headers(request)
      request.delete('range')
    }

    const headers = new Headers(options.headers)
    const previous = new Headers()
    if (existingHeaders instanceof Headers || Array.isArray(existingHeaders)) {
      for (const [key, value] of existingHeaders) {
        previous.append(key, value)
      }
    } else {
      for (const [key, value] of Object.entries(existingHeaders || {})) {
        for (const item of Array.isArray(value) ? value : [value]) {
          previous.append(key, String(item))
        }
      }
    }

    for (const [key, value] of previous) {
      if (key === 'vary') {
        const names = value
          .toLowerCase()
          .split(',')
          .map(part => part.trim())
        mergeVary(headers, names)
      } else if (key !== 'set-cookie') {
        headers.set(key, value)
      }
    }

    if (previous.has('set-cookie')) {
      headers.delete('set-cookie')
      for (const cookie of previous.getSetCookie()) {
        headers.append('set-cookie', cookie)
      }
    }

    mergeVary(headers, ['accept-encoding'])
    if (asset.deltas.length || asset.registration) {
      mergeVary(headers, ['sec-fetch-site', 'sec-fetch-mode', 'origin'])
    }

    if (asset.deltas.length) {
      mergeVary(headers, ['available-dictionary'])
    }

    const candidates = representations(asset, request, headers)
    if (!candidates.length) {
      return emptyNegotiationResponse(406, headers)
    }

    for (const candidate of candidates) {
      let handle
      try {
        handle = await open(candidate.file, 'r')
      } catch (error) {
        if (error.code === 'ENOENT' || error.code === 'ENOTDIR') {
          continue
        }

        throw error
      }

      try {
        // A deploy may remove or replace a file after startup. Only stream the indexed file.
        const info = await handle.stat()
        if (
          info.ino !== candidate.ino ||
          info.dev !== candidate.dev ||
          info.size !== candidate.size ||
          info.mtimeMs !== candidate.mtimeMs
        ) {
          await handle.close()
          continue
        }

        return await serve(asset, candidate, handle, method, request, headers)
      } catch (error) {
        await handle.close()
        throw error
      }
    }

    return emptyNegotiationResponse(404, headers)
  }
}

export async function createFetchHandler(options) {
  const resolve = await createResolver(options)
  return (request, headers) =>
    resolve(request.url, request.method, request.headers, headers)
}
