import { syncRepresentationHeaders } from './headers.js'
import { createFetchHandler } from './fetch.js'

export async function honoMiddleware(options) {
  const handle = await createFetchHandler(options)
  return async function dictionaryAssets(context, next) {
    const response = await handle(context.req.raw, context.res.headers)
    if (response) {
      syncRepresentationHeaders(context.res.headers, response)
      return response
    }

    return next()
  }
}
