import { expressMiddleware } from './express.js'
import { fastifyPlugin } from './fastify.js'

/** Install during bootstrap, before app.init() or app.listen(). */
export async function installNestAssets(app, options) {
  const adapter = app.getHttpAdapter()
  if (adapter.getType() === 'fastify') {
    await adapter.getInstance().register(fastifyPlugin, options)
  } else if (adapter.getType() === 'express') {
    app.use(await expressMiddleware(options))
  } else {
    throw new Error('Unsupported Nest HTTP adapter: ' + adapter.getType())
  }
}
