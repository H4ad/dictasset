import type { ServerOptions } from './http.js'
import type { EventHandler } from 'h3'

export type { ServerOptions } from './http.js'

export function h3Middleware(options: ServerOptions): Promise<EventHandler>
