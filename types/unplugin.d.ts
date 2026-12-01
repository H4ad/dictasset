import type { UnpluginInstance } from 'unplugin'
import type { BuildOptions } from './build.js'

export type PluginOptions = Omit<BuildOptions, 'outDir'> & { outDir?: string }

declare const plugin: UnpluginInstance<PluginOptions | undefined, false>

export default plugin
