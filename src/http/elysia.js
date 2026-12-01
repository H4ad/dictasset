import { createFetchHandler } from './fetch.js'

/** Mount as a GET and HEAD route inside the application's public assets scope. */
export async function elysiaHandler(options) {
  const serve = await createFetchHandler(options)
  return async ({ request, set }) =>
    (await serve(request, set.headers)) ?? new Response(null, { status: 404 })
}
