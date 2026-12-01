import { syncRepresentationHeaders } from './headers.js'
import { createFetchHandler } from './fetch.js'

export async function h3Middleware(options) {
  const handle = await createFetchHandler(options)
  return async function dictionaryAssets(event, next) {
    const response = await handle(event.req, event.res.headers)
    if (response) {
      syncRepresentationHeaders(event.res.headers, response)
      return response
    }

    return next()
  }
}
