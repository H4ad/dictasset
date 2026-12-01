import { appendFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { setTimeout } from 'node:timers/promises'

export async function bundleWith(tool, entry, outDir, filename, previous) {
  const plugin = (await import('dictasset/' + tool)).default({ previous })
  const root = dirname(entry)
  const output = { dir: outDir, entryFileNames: filename }
  if (tool === 'rollup' || tool === 'rolldown') {
    const api = await import(tool)
    const plugins = [plugin]
    if (tool === 'rollup') {
      plugins.unshift({
        name: 'async-footer',
        async writeBundle() {
          await setTimeout(100)
          await appendFile(join(outDir, filename), '\n/* final footer */\n')
        },
      })
    }
    const bundle = await api[tool]({ input: entry, plugins })
    try {
      await bundle.write(output)
    } finally {
      await bundle.close()
    }
  } else if (tool === 'vite') {
    const { build } = await import('vite')
    await build({
      root,
      configFile: false,
      plugins: [plugin],
      logLevel: 'error',
      build: { outDir, rolldownOptions: { input: entry, output } },
    })
  } else if (tool === 'esbuild') {
    const { build } = await import('esbuild')
    await build({
      entryPoints: [entry],
      bundle: true,
      outfile: join(outDir, filename),
      plugins: [plugin],
    })
  } else if (tool === 'webpack' || tool === 'rspack') {
    const api = await import(tool === 'webpack' ? 'webpack' : '@rspack/core')
    const compiler = api[tool === 'webpack' ? 'default' : 'rspack']({
      context: root,
      mode: 'production',
      entry,
      output: { path: outDir, filename },
      plugins: [plugin],
    })
    try {
      await new Promise((ok, fail) =>
        compiler.run((err, stats) => {
          if (err || stats.hasErrors()) fail(err ?? Error(stats.toString('errors-only')))
          else ok()
        }),
      )
    } finally {
      await new Promise((ok, fail) => compiler.close(err => (err ? fail(err) : ok())))
    }
  } else if (tool === 'rsbuild') {
    const { createRsbuild } = await import('@rsbuild/core')
    const builder = await createRsbuild({
      cwd: root,
      rsbuildConfig: {
        mode: 'production',
        source: { entry: { app: entry } },
        output: {
          distPath: { root: outDir, js: '' },
          filename: { js: filename },
          target: 'web',
        },
        plugins: [plugin],
      },
    })
    const result = await builder.build()
    await result.close()
  } else if (tool === 'bun') {
    const result = await Bun.build({
      entrypoints: [entry],
      outdir: outDir,
      target: 'browser',
      naming: filename,
      plugins: [plugin],
    })
    if (!result.success) throw new AggregateError(result.logs)
  } else if (tool === 'farm') {
    const { build } = await import('@farmfe/core')
    await build({
      root,
      compilation: {
        input: { app: entry },
        output: {
          path: outDir,
          entryFilename: filename,
          targetEnv: 'browser-esnext',
        },
        persistentCache: false,
      },
      plugins: [plugin],
    })
  } else {
    throw Error('Unknown bundler ' + tool)
  }
}

if (process.argv[2]) await bundleWith(...JSON.parse(process.argv[2]))
