import type { ServerOptions } from './http.js'
export type { ServerOptions } from './http.js'
import type { EventHandler } from 'h3'
export function h3Middleware(options: ServerOptions): Promise<EventHandler>
