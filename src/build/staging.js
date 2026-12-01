import { lstat, mkdir, mkdtemp, readdir, rm } from 'node:fs/promises'
import { basename, join } from 'node:path'

function alive(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    if (error.code === 'ESRCH') {
      return false
    }

    throw error
  }
}

// A unique marker lets a later invocation distinguish a live writer from a
// killed process. Claim before scanning so two writers cannot both enter.
export async function withStaging(root, build) {
  const state = join(root, '.dictasset')
  await mkdir(state, { recursive: true })

  if (!(await lstat(state)).isDirectory()) {
    throw new Error('Invalid dictionary staging directory')
  }

  const work = await mkdtemp(join(state, 'build-' + process.pid + '-'))

  try {
    for (const entry of await readdir(state, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name === basename(work)) {
        continue
      }

      const owner = /^build-(\d+)-[a-zA-Z0-9]{6}$/.exec(entry.name)

      if (!owner) {
        continue
      }

      if (alive(Number(owner[1]))) {
        throw new Error('Dictionary build already running for ' + root)
      }

      await rm(join(state, entry.name), { recursive: true, force: true })
    }

    return await build(work)
  } finally {
    await rm(work, { recursive: true, force: true })
  }
}
