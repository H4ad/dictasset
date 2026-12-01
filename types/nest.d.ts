import type { ServerOptions } from './http.js'
import type { INestApplication } from '@nestjs/common'

export type { ServerOptions } from './http.js'

export function installNestAssets(
  app: INestApplication,
  options: ServerOptions,
): Promise<void>
