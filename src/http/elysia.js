import { representationHeaders } from './headers.js'
import { createFetchHandler } from './fetch.js'

/** Mount as a GET and HEAD route inside the application's public assets scope. */
export async function elysiaHandler(options) {
  const serve = await createFetchHandler(options)
  return async ({ request, set }) => {
    const response = await serve(request, set.headers)
    if (
      response?.status === 406 ||
      (response?.status === 404 && response.headers.has('vary'))
    ) {
      // Elysia merges host headers back into the negotiated response.
      for (const key of Object.keys(set.headers)) {
        if (representationHeaders.includes(key.toLowerCase())) {
          delete set.headers[key]
        }
      }
    }

    return response ?? new Response(null, { status: 404 })
  }
}
