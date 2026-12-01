import type { ServerOptions } from './http.js'

export type { ServerOptions } from './http.js'

export function h3Middleware(
  options: ServerOptions,
): Promise<
  (
    event: { req: Request; res: { headers: Headers } },
    next: () => unknown,
  ) => Promise<unknown>
>
