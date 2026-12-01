import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { copyHeaders } from './headers.js'
import { createResolver } from './fetch.js'

export async function createNodeResolver(options) {
  const resolve = await createResolver(options)
  return (req, headers, { target, privateOnly } = {}) => {
    // Frameworks may preserve the external URL while exposing a stripped URL
    // to mounted middleware. An explicit requestBase describes the latter.
    const path =
      target ??
      (options.requestBase === undefined ? req.originalUrl : undefined) ??
      req.url ??
      '/'
    // A URL object would erase dot segments before a mounted fallback sees them.
    const pathname = path.replace(/^https?:\/\/[^/\\?#]*/i, '').split(/[?#]/, 1)[0]
    return resolve(pathname, req.method, new Headers(req.headers), headers, privateOnly)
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
  const resolve = await createNodeResolver(options)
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
