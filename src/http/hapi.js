import { Readable } from 'node:stream'
import { copyHeaders } from './headers.js'
import { createNodeResolver } from './node.js'

export const hapiPlugin = {
  name: 'dictasset',
  async register(server, options) {
    const resolve = await createNodeResolver(options)
    server.ext('onPreResponse', async (request, toolkit) => {
      const previous = request.response
      // Keep route authorization and explicit host errors. A URL without a host
      // route can still name an asset from this public deployment.
      if (previous.isBoom) {
        if (
          previous.output.statusCode !== 404 ||
          server.match(request.method, request.path, request.info.hostname)
        ) {
          return toolkit.continue
        }
      } else if (previous.statusCode >= 300 && previous.statusCode !== 304) {
        return toolkit.continue
      }

      const headers = { ...request.raw.res.getHeaders(), ...previous.headers }
      delete headers['content-type'] // The previous handler may have produced a different representation.
      const response = await resolve(request.raw.req, headers, {
        privateOnly: !previous.isBoom && previous.statusCode !== 200,
      })
      if (!response) {
        return toolkit.continue
      }

      if (previous.source instanceof Readable) {
        previous.source.destroy()
      }

      const result = toolkit
        .response(response.body ? Readable.fromWeb(response.body) : null)
        .code(response.status)
      copyHeaders(
        response,
        (key, value) => result.header(key, value),
        key => request.raw.res.removeHeader(key),
      )
      return result
    })
  },
}
