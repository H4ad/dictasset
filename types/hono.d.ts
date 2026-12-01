import type { ServerOptions } from './http.js'
export type { ServerOptions } from './http.js'
import type { MiddlewareHandler } from 'hono'
export function honoMiddleware(options: ServerOptions): Promise<MiddlewareHandler>
