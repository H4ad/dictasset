import { Readable } from 'node:stream'
import { copyHeaders } from './headers.js'
import { createNodeResolver } from './node.js'

export async function koaMiddleware(options) {
  const resolve = await createNodeResolver(options)
  return async function dictionaryAssets(ctx, next) {
    const response = await resolve(ctx.req, ctx.response.headers)
    if (!response) {
      return next()
    }

    ctx.body = response.body ? Readable.fromWeb(response.body) : null
    ctx.status = response.status
    copyHeaders(
      response,
      (key, value) => ctx.set(key, value),
      key => ctx.remove(key),
    )
  }
}
