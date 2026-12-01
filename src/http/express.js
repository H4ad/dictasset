import { createNodeResolver, nodeMiddleware } from './node.js'

export async function expressMiddleware(options) {
  const resolve = await createNodeResolver(options)
  return nodeMiddleware((req, headers) => {
    // Connect and the default Express router match mount prefixes case-insensitively.
    const caseSensitiveMount = req.app?.enabled?.('case sensitive routing') ?? false
    return resolve(req, headers, caseSensitiveMount)
  })
}
