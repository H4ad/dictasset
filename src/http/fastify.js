import { Readable } from 'node:stream'
import { copyHeaders } from './headers.js'
import { createNodeResolver } from './node.js'

export async function fastifyPlugin(instance, options) {
  const resolve = await createNodeResolver(options)
  instance.addHook('onSend', async (request, reply, payload) => {
    if (reply.statusCode !== 200 && !(request.is404 && reply.statusCode === 404)) {
      return payload
    }

    const headers = reply.getHeaders()
    delete headers['content-type']
    const response = await resolve(request.raw, headers)
    if (!response) {
      return payload
    }

    if (payload instanceof Readable) {
      payload.destroy()
    }

    copyHeaders(
      response,
      (key, value) => {
        if (key === 'set-cookie') {
          reply.removeHeader(key)
        }

        reply.header(key, value)
      },
      key => reply.removeHeader(key),
    )
    reply.code(response.status)
    return response.body ? Readable.fromWeb(response.body) : null
  })
}

// Fastify's plugin metadata installs the hook in the scope where the host registers it.
fastifyPlugin[Symbol.for('skip-override')] = true
