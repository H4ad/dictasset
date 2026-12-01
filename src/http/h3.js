import { createNodeResolver, writeNodeResponse } from './node.js'

export async function h3Middleware(options) {
  const resolve = await createNodeResolver(options)
  return async function dictionaryAssets(event) {
    const response = await resolve(event.node.req, event.node.res.getHeaders())
    if (response) {
      await writeNodeResponse(event.node.res, response)
    }
  }
}
