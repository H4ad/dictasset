import { Readable } from 'node:stream'
import { copyHeaders } from './headers.js'
import { createNodeResolver } from './node.js'

export async function fastifyPlugin(instance, options) {
  const resolve = await createNodeResolver(options)
  const config = instance.initialConfig
  const semicolonDelimiter =
    config.routerOptions?.useSemicolonDelimiter ?? config.useSemicolonDelimiter
  instance.addHook('onSend', async (request, reply, payload) => {
    // Fastify applies a native Response's status and headers after onSend.
    const nativeResponse = Object.prototype.toString.call(payload) === '[object Response]'
    const unmatched = request.is404 && reply.statusCode === 404
    if (
      (!unmatched && reply.statusCode >= 400) ||
      (nativeResponse && payload.status >= 400)
    ) {
      return payload
    }

    const headers = reply.getHeaders()
    if (nativeResponse) {
      for (const [key, value] of payload.headers) {
        if (key !== 'set-cookie') {
          headers[key] = value
        }
      }

      const cookies = payload.headers.getSetCookie()
      if (cookies.length) {
        headers['set-cookie'] = [headers['set-cookie'] ?? [], cookies].flat()
      }
    }

    delete headers['content-type']
    const privateOnly =
      (!unmatched && reply.statusCode !== 200) ||
      (nativeResponse && payload.status !== 200)
    const target = semicolonDelimiter ? request.url.split(';', 1)[0] : request.url
    let response
    if (config.useSemicolonDelimiter && !semicolonDelimiter && target.includes(';')) {
      // Fastify's config snapshot defaults an omitted nested delimiter to false,
      // even when the router inherits the legacy top-level setting.
      response = await resolve(request.raw, headers, {
        target: target.split(';', 1)[0],
        privateOnly: true,
      })
    }

    response ??= await resolve(request.raw, headers, { target, privateOnly })
    if (!response) {
      return payload
    }

    const discarded = nativeResponse ? payload.body : payload
    if (discarded instanceof Readable) {
      discarded.destroy()
    } else if (typeof discarded?.getReader === 'function') {
      // Cancelling one branch of a teed stream can wait for its sibling indefinitely.
      discarded.cancel().catch(error => {
        request.log.warn({ err: error }, 'Could not cancel replaced response body')
      })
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
