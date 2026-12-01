import { spawnSync } from 'node:child_process'
import { appendFile, mkdtemp, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { extractImages, imageHistory, lines } from './history.js'

async function localHistory(paths) {
  const history = []

  for (const path of paths) {
    try {
      if (!(await stat(path)).isDirectory()) {
        throw new Error('Expected a previous release directory')
      }

      history.push(resolve(path))
    } catch (error) {
      if (error.code !== 'ENOENT') {
        throw error
      }

      console.warn('dictasset: skipping unavailable previous directory ' + path)
    }
  }

  return history
}

async function run(env) {
  if (!env.DICTASSET_OUT_DIR || /[\r\n]/.test(env.DICTASSET_OUT_DIR)) {
    throw new Error('A single out-dir is required')
  }

  const out = resolve(env.DICTASSET_OUT_DIR)
  const history = await localHistory(lines(env.DICTASSET_PREVIOUS))
  const images = imageHistory(env)
  const scratch = await mkdtemp(join(env.RUNNER_TEMP || tmpdir(), 'dictasset-action-'))

  try {
    history.push(...(await extractImages(images, env.DICTASSET_IMAGE_PATH, scratch)))

    const cli = fileURLToPath(new URL('../src/cli.js', import.meta.url))
    const args = [cli, 'build', '--out', out]

    for (const dir of history) {
      args.push('--previous', dir)
    }

    for (const [name, value] of Object.entries({
      'min-size': env.DICTASSET_MIN_SIZE,
      'min-savings': env.DICTASSET_MIN_SAVINGS,
      encodings: env.DICTASSET_ENCODINGS,
      report: env.DICTASSET_REPORT,
      concurrency: env.DICTASSET_CONCURRENCY,
    })) {
      if (value) {
        args.push('--' + name, value)
      }
    }

    const result = spawnSync(process.execPath, args, { stdio: 'inherit' })

    if (result.error) {
      throw result.error
    }

    if (result.status !== 0) {
      throw new Error('Dictionary build or verification failed')
    }

    if (env.GITHUB_OUTPUT) {
      await appendFile(
        env.GITHUB_OUTPUT,
        'manifest=' + join(out, 'dictasset.json') + '\n',
      )
    }
  } finally {
    await rm(scratch, { recursive: true, force: true })
  }
}

run(process.env).catch(error => {
  console.error(error.message)
  process.exitCode = 1
})
