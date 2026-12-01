import type { ServerOptions } from './http.js'
import type { MiddlewareHandler } from 'hono'

export type { ServerOptions } from './http.js'

export function honoMiddleware(options: ServerOptions): Promise<MiddlewareHandler>
