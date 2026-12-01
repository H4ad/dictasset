import type { ServerOptions } from './http.js'
export type { ServerOptions } from './http.js'
import type { Middleware } from 'koa'
export function koaMiddleware(options: ServerOptions): Promise<Middleware>
