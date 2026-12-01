import { dirname, resolve } from 'node:path'
import { createUnplugin } from 'unplugin'
import { buildDictionaries } from '../build/index.js'
import { farmResources } from './farm-resources.js'

/** Operate on the final bytes, after names and content hashes have settled. */
export default createUnplugin((options = {}) => {
  const build = (directory, root = process.cwd()) => {
    const output = options.outDir ?? directory

    if (!output) {
      throw new Error('dictasset requires a build output directory')
    }

    return buildDictionaries({ ...options, outDir: resolve(root, output) })
  }

  function writeBundle(output) {
    return build(output.dir ?? (output.file && dirname(output.file)))
  }

  function afterEmit(compiler) {
    compiler.hooks.afterEmit.tapPromise('dictasset', async compilation => {
      if (compilation.errors.length || compiler.options.mode === 'development') {
        return
      }

      if (compiler.parentCompilation || compiler.options.externalsPresets?.node) {
        return
      }

      await build(compiler.outputPath, compiler.context)
    })
  }

  return {
    name: 'dictasset',
    enforce: 'post',
    vite: {
      apply: 'build',
      applyToEnvironment: env => env.config.consumer === 'client',
      writeBundle(output) {
        if (this.environment?.config.build.ssr) {
          return
        }

        return writeBundle(output)
      },
    },
    rollup: { writeBundle: { order: 'post', sequential: true, handler: writeBundle } },
    rolldown: { writeBundle },
    webpack: afterEmit,
    rspack: afterEmit,
    rsbuild: {
      setup(api) {
        api.onAfterBuild(async ({ environments, stats }) => {
          if (stats?.hasErrors()) {
            return
          }

          for (const env of Object.values(environments)) {
            if (env.config.output.target === 'web') {
              await build(env.distPath)
            }
          }
        })
      },
    },
    esbuild: {
      setup(ctx) {
        const config = ctx.initialOptions

        ctx.onEnd(async result => {
          if (result.errors.length || config.platform === 'node') {
            return
          }

          if (config.write === false) {
            throw new Error('dictasset needs esbuild write: true')
          }

          await build(
            config.outdir ?? (config.outfile && dirname(config.outfile)),
            config.absWorkingDir,
          )
        })
      },
    },
    bun: {
      setup(ctx) {
        ctx.onEnd(async result => {
          if (result.success === false || ['node', 'bun'].includes(ctx.config.target)) {
            return
          }

          await build(ctx.config.outdir)
        })
      },
    },
    farm: farmResources(options),
  }
})
