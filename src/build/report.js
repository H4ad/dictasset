function order(a, b) {
  return a < b ? -1 : a > b ? 1 : 0
}

export function finishReport(report, manifestText) {
  // Encoding tasks finish concurrently. Keep the report stable across runs.
  report.variants.sort(
    (a, b) =>
      order(a.path, b.path) || order(a.dictionary, b.dictionary) || order(a.encoding, b.encoding),
  )
  report.pairingSkips.sort(
    (a, b) =>
      order(a.path, b.path) || order(a.dictionary, b.dictionary) || order(a.reason, b.reason),
  )
  const manifestBytes = Buffer.byteLength(manifestText)
  const variantBytes = report.variants.reduce(
    (n, v) => n + (v.status === 'written' ? v.wireBytes : 0),
    0,
  )
  return { ...report, manifestBytes, variantBytes, totalBytes: manifestBytes + variantBytes }
}
