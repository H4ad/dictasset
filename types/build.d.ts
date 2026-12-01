export type Encoding = 'dcb' | 'dcz'

export interface Registration {
  match: string
  destination: 'script' | 'style'
}

export interface Family extends Registration {
  family: string
}

export interface Variant {
  path: string
  dictionary: string
  encoding: Encoding
  size: number
}

export interface Asset {
  path: string
  family: string
  sha256: string
  registration?: Registration
  variants: Variant[]
}

export interface Manifest {
  version: 1
  assets: Asset[]
}

export interface BuildReport {
  registrationSkips: {
    path: string
    reason: 'too-small' | 'ambiguous-pattern' | 'unrecognized-name'
  }[]
  pairingSkips: {
    path: string
    reason: 'no-matching-seed' | 'identical' | 'outside-scope'
    dictionary?: string
  }[]
  variants: {
    path: string
    dictionary: string
    encoding: Encoding
    status: 'written' | 'insufficient-savings' | 'window-limit'
    wireBytes: number
    baselineBytes: number
    savingsBytes: number
  }[]
  manifestBytes: number
  variantBytes: number
  totalBytes: number
}

export interface BuildOptions {
  onReport?: (report: BuildReport) => void | Promise<void>
  outDir: string
  previous?: string[]
  identify?: (
    relativePath: string,
  ) => Family | null | undefined | Promise<Family | null | undefined>
  minSize?: number
  minSavings?: number
  concurrency?: number
  encodings?: Encoding[]
}

export function buildDictionaries(options: BuildOptions): Promise<Manifest>
