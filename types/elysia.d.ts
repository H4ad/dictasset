import type { ServerOptions } from './http.js'

export type { ServerOptions } from './http.js'

export function elysiaHandler(
  options: ServerOptions,
): Promise<
  (context: {
    request: Request
    set: { headers: Record<string, unknown> }
  }) => Promise<Response>
>
