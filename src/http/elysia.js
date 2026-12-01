import { representationHeaders, syncRepresentationHeaders } from './headers.js'
import { createFetchHandler } from './fetch.js'

/** Mount as a GET and HEAD route inside the application's public assets scope. */
export async function elysiaHandler(options) {
  const serve = await createFetchHandler(options)
  return async ({ request, set }) => {
    const response =
      (await serve(request, set.headers)) ?? new Response(null, { status: 404 })
    // Elysia merges staged headers after this handler returns.
    if (set.headers instanceof Headers) {
      syncRepresentationHeaders(set.headers, response)
    } else {
      for (const key of Object.keys(set.headers)) {
        if (representationHeaders.includes(key.toLowerCase())) {
          delete set.headers[key]
        }
      }
    }

    return response
  }
}
