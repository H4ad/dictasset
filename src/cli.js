#!/usr/bin/env node
import { parseArgs } from 'node:util'
import { reportWriter } from './build/write-report.js'
import { buildDictionaries } from './build/index.js'

const usage = `Usage: dictasset build --out <directory> [--previous <directory>]...
       [--min-size <bytes>] [--min-savings <fraction>]
       [--encodings dcz,dcb] [--concurrency <count>] [--report <file>]`

async function main([command, ...args]) {
  if (
    command === '--help' ||
    command === '-h' ||
    (command === 'build' && args.includes('--help'))
  ) {
    console.log(usage)
    return
  }
  if (command !== 'build') throw new Error(usage)
  const { values } = parseArgs({
    args,
    options: {
      out: { type: 'string' },
      previous: { type: 'string', multiple: true },
      'min-size': { type: 'string' },
      'min-savings': { type: 'string' },
      encodings: { type: 'string' },
      concurrency: { type: 'string' },
      report: { type: 'string' },
    },
  })
  if (!values.out) throw new Error(usage)
  const optionalNumber = value => (value === undefined ? undefined : Number(value))
  const manifest = await buildDictionaries({
    outDir: values.out,
    previous: values.previous,
    onReport: values.report
      ? await reportWriter(values.report, [values.out, ...(values.previous ?? [])])
      : undefined,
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
