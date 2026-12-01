import type { ServerOptions } from './http.js'

export type { ServerOptions } from './http.js'

export function createFetchHandler(
  options: ServerOptions,
): Promise<(request: Request, headers?: HeadersInit) => Promise<Response | undefined>>
