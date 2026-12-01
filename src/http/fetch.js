import { open } from 'node:fs/promises'
import { extname, posix } from 'node:path'
import { Readable } from 'node:stream'
import { emptyNegotiationResponse } from './headers.js'
import { loadCatalog } from './catalog.js'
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

function requestPath(pathname, mount) {
  const parts = []
  let invalid = false
  for (const segment of pathname.split('/')) {
    if (!segment) {
      continue
    }

    let part = segment
    try {
      part = decodeURIComponent(segment)
    } catch {
      invalid = true
    }

    if (part === '.' || part === '..' || /[/\\\0]/.test(part)) {
      invalid = true
    }

    parts.push(part)
  }

  // Routers can decode, fold case and collapse slashes before the static fallback.
  const mounted = segments =>
    mount.every((part, index) => segments[index]?.toLowerCase() === part)
  if (invalid) {
    const decodedPath = '/' + parts.join('/').replaceAll('\\', '/')
    const uncleaned = decodedPath.split('/').filter(Boolean)
    const cleaned = posix.normalize(decodedPath).split('/').filter(Boolean)
    if (mounted(uncleaned) || mounted(cleaned)) {
      throw new Error('Invalid path')
    }

    return
  }

  if (mounted(parts)) {
    return parts.slice(mount.length).join('/')
  }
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
  const { assets, isPrivate, base } = await loadCatalog(options)
  const mount = base
    .split('/')
    .filter(Boolean)
    .map(part => decodeURIComponent(part).toLowerCase())
  return async (pathname, method, request, existingHeaders, privateOnly = false) => {
    let name
    try {
      name = requestPath(pathname, mount)
    } catch {
      return new Response(null, { status: 400 })
    }

    if (name === undefined) {
      return
    }

    if (isPrivate(name)) {
      return new Response(null, { status: 404 })
    }

    if (
      privateOnly ||
      !pathname.startsWith(base) ||
      (method !== 'GET' && method !== 'HEAD')
    ) {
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
    resolve(new URL(request.url).pathname, request.method, request.headers, headers)
}
