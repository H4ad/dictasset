import type { Reporter } from '@parcel/plugin'
import type { BuildOptions } from './build.js'

export default function dictionaryReporter(options?: Partial<BuildOptions>): Reporter
