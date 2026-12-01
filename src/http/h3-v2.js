import { syncRepresentationHeaders } from './headers.js'
import { createFetchHandler } from './fetch.js'

export async function h3Middleware(options) {
  const handle = await createFetchHandler(options)
  return async function dictionaryAssets(event, next) {
    // H3 appends staged cookies when it merges the returned Response.
    const headers = new Headers(event.res.headers)
    headers.delete('set-cookie')
    const response = await handle(event.req, headers)
    if (response) {
      // H3 merges only its error headers on 4xx responses. A negotiated error
      // still carries the host headers from the asset request.
      if (response.status >= 400 && response.headers.has('vary')) {
        for (const cookie of event.res.headers.getSetCookie()) {
          response.headers.append('set-cookie', cookie)
        }
      }

      syncRepresentationHeaders(event.res.headers, response)
      return response
    }

    return next()
  }
}
