import type { ServerOptions } from './http.js'
import type { RequestHandler } from 'express'

export type { ServerOptions } from './http.js'

export function expressMiddleware(options: ServerOptions): Promise<RequestHandler>
