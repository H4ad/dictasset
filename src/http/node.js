import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { copyHeaders } from './headers.js'
import { createResolver } from './fetch.js'

export async function createNodeResolver(options) {
  const resolve = await createResolver(options)
  return (req, headers, caseSensitiveMount) => {
    // Frameworks may preserve the external URL while exposing a stripped URL
    // to mounted middleware. An explicit requestBase describes the latter.
    const target =
      (options.requestBase === undefined ? req.originalUrl : undefined) ?? req.url ?? '/'
    const url = 'http://localhost' + (target.startsWith('/') ? target : '/')
    return resolve(url, req.method, new Headers(req.headers), headers, caseSensitiveMount)
  }
}

export async function writeNodeResponse(res, response) {
  res.statusCode = response.status
  copyHeaders(
    response,
    (key, value) => res.setHeader(key, value),
    key => res.removeHeader(key),
  )
  if (!response.body) {
    res.end()
    return
  }

  await pipeline(Readable.fromWeb(response.body), res)
}

export async function createNodeHandler(options) {
  return nodeMiddleware(await createNodeResolver(options))
}

export function nodeMiddleware(resolve) {
  return async function handle(req, res, next) {
    try {
      const response = await resolve(req, res.getHeaders())
      if (response) {
        return await writeNodeResponse(res, response)
      }

      if (next) {
        return next()
      }

      res.statusCode = 404
      res.end()
    } catch (error) {
      if (next) {
        return next(error)
      }

      if (res.headersSent) {
        return res.destroy(error)
      }

      res.statusCode = 500
      res.end()
    }
  }
}
