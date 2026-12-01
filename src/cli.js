#!/usr/bin/env node
import { parseArgs } from 'node:util'
import { reportWriter } from './build/write-report.js'
import { buildDictionaries } from './build/index.js'

const usage = `Usage: dictasset build <directory> [--previous <directory>]...
       [--min-size <bytes>] [--min-savings <fraction>]
       [--encodings dcz,dcb] [--concurrency <count>] [--report <file>]`

const help = `${usage}

Run your frontend build first. Example files under the project root:

  dist/                         current frontend output
    assets/editor-b2c3d4e5.js   original, uncompressed asset
  releases/v1/                  --previous: saved copy of a deployed build
    dictasset.json              manifest from that build
    assets/editor-a1b2c3d4.js   original bytes served by that release
  reports/                      existing directory for the optional report

First release:  dictasset build ./dist
Later release:  dictasset build ./dist --previous releases/v1 --report reports/dictasset-build.json

The builder scans <directory> recursively and writes dictasset.json there.
You can also specify the build directory with --out <directory>.
Retained variants sit beside the current asset as <asset>.<old-sha256>.dcb or
<asset>.<old-sha256>.dcz. The optional report goes outside both release trees.`

async function main([command, ...args]) {
  if (
    command === '--help' ||
    command === '-h' ||
    (command === 'build' && args.includes('--help'))
  ) {
    console.log(help)
    return
  }

  if (command !== 'build') {
    throw new Error(usage)
  }

  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      out: { type: 'string', multiple: true },
      previous: { type: 'string', multiple: true },
      'min-size': { type: 'string' },
      'min-savings': { type: 'string' },
      encodings: { type: 'string' },
      concurrency: { type: 'string' },
      report: { type: 'string' },
    },
  })

  const directories = [...positionals, ...(values.out ?? [])]

  if (directories.length > 1) {
    throw new Error(
      'Specify one build directory, either as an argument or with --out.\n' + usage,
    )
  }

  const [outDir] = directories

  if (!outDir) {
    throw new Error(usage)
  }

  const optionalNumber = value => (value === undefined ? undefined : Number(value))
  const onReport = values.report
    ? await reportWriter(values.report, [outDir, ...(values.previous ?? [])])
    : undefined

  const manifest = await buildDictionaries({
    outDir,
    previous: values.previous,
    onReport,
    minSize: optionalNumber(values['min-size']),
    minSavings: optionalNumber(values['min-savings']),
    encodings: values.encodings?.split(','),
    concurrency: optionalNumber(values.concurrency),
  })

  const total = manifest.assets.reduce((sum, asset) => sum + asset.variants.length, 0)
  console.log(`dictasset: ${manifest.assets.length} assets, ${total} verified variants`)
}

main(process.argv.slice(2)).catch(error => {
  console.error(error.message)
  process.exitCode = 1
})
