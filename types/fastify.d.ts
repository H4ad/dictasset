import type { ServerOptions } from './http.js'
import type { FastifyPluginAsync } from 'fastify'

export type { ServerOptions } from './http.js'

export const fastifyPlugin: FastifyPluginAsync<ServerOptions>
