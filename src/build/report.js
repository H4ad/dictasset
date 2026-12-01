function order(left, right) {
  if (left < right) {
    return -1
  }

  if (left > right) {
    return 1
  }

  return 0
}

export function finishReport(report, manifestText) {
  // Encoding tasks finish concurrently. Keep the report stable across runs.
  report.variants.sort(
    (left, right) =>
      order(left.path, right.path) ||
      order(left.dictionary, right.dictionary) ||
      order(left.encoding, right.encoding),
  )
  report.pairingSkips.sort(
    (left, right) =>
      order(left.path, right.path) ||
      order(left.dictionary, right.dictionary) ||
      order(left.reason, right.reason),
  )

  const manifestBytes = Buffer.byteLength(manifestText)
  const variantBytes = report.variants.reduce(
    (total, variant) => total + (variant.status === 'written' ? variant.wireBytes : 0),
    0,
  )

  return {
    ...report,
    manifestBytes,
    variantBytes,
    totalBytes: manifestBytes + variantBytes,
  }
}
