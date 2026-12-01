import { mkdtemp, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, join, relative, resolve, sep } from 'node:path'

// Keep diagnostics separate from the release trees, including previous
// releases whose immutable contents must still match the manifest hashes.
export async function reportWriter(file, releases) {
  const directory = await realpath(dirname(resolve(file)))
  const output = join(directory, basename(file))

  for (const release of releases) {
    const name = relative(await realpath(release), output)

    if (name !== '..' && !name.startsWith('..' + sep)) {
      throw new Error('Place the report outside the release directories')
    }
  }

  return async report => {
    const stage = await mkdtemp(join(directory, '.dictasset-report-'))

    try {
      const temporary = join(stage, 'report')
      await writeFile(temporary, JSON.stringify(report, null, 2) + '\n')
      await rename(temporary, output)
    } finally {
      await rm(stage, { recursive: true, force: true })
    }
  }
}
