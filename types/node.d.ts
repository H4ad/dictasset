import type { ServerOptions } from './http.js'
import type { IncomingMessage, ServerResponse } from 'node:http'

export type { ServerOptions } from './http.js'

export function createNodeHandler(
  options: ServerOptions,
): Promise<
  (
    req: IncomingMessage,
    res: ServerResponse,
    next?: (error?: unknown) => void,
  ) => Promise<void>
>
