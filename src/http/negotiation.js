function preferences(header) {
  const result = new Map()
  for (const part of (header || '').split(',')) {
    const [name, ...params] = part.trim().toLowerCase().split(';')
    if (!name) continue
    let weight = 1
    for (const parameter of params) {
      const [key, value] = parameter.split('=').map(word => word.trim())
      if (key === 'q')
        weight = /^(?:0(?:\.\d{0,3})?|1(?:\.0{0,3})?)$/.test(value) ? Number(value) : 0
    }
    result.set(name.trim(), weight)
  }
  return result
}

export function availableHash(header) {
  if (!header || !/^:[a-zA-Z0-9+/]{43}=:$/.test(header.trim())) return
  const encoded = header.trim().slice(1, -1)
  const hash = Buffer.from(encoded, 'base64')
  if (hash.toString('base64') === encoded) return hash.toString('hex')
}

export function allowsDictionary(headers, responseHeaders) {
  const site = headers.get('sec-fetch-site')
  const mode = headers.get('sec-fetch-mode')
  if (!site || site === 'same-origin' || !mode || mode === 'navigate' || mode === 'same-origin')
    return true
  const origin = headers.get('origin')
  const allow = responseHeaders.get('access-control-allow-origin')
  return mode === 'cors' && !!origin && (allow === '*' || allow === origin)
}

export function representations(asset, headers, responseHeaders) {
  const weights = preferences(headers.get('accept-encoding'))
  const identityWeight = weights.get('identity') ?? (weights.get('*') === 0 ? 0 : 0.0001)
  const hash = availableHash(headers.get('available-dictionary'))
  const candidates = [...asset.ordinary]
  if (hash && allowsDictionary(headers, responseHeaders))
    candidates.push(...asset.deltas.filter(delta => delta.dictionary === hash))

  const ranked = candidates
    .map(file => {
      const weight =
        file.encoding === 'identity'
          ? identityWeight
          : (weights.get(file.encoding) ?? (file.dictionary ? 0 : (weights.get('*') ?? 0)))
      return { file, weight }
    })
    .filter(candidate => candidate.weight > 0)
  ranked.sort((a, b) => b.weight - a.weight || a.file.size - b.file.size)
  if (headers.has('range') && identityWeight > 0) {
    const identity = asset.ordinary[0]
    return [
      identity,
      ...ranked.filter(candidate => candidate.file !== identity).map(candidate => candidate.file),
    ]
  }
  return ranked.map(candidate => candidate.file)
}

export function mergeVary(headers, values) {
  const vary = new Set(
    (headers.get('vary') || '')
      .split(',')
      .map(word => word.trim().toLowerCase())
      .filter(Boolean),
  )
  if (vary.has('*')) return
  for (const value of values) vary.add(value)
  if (vary.size) headers.set('vary', [...vary].join(', '))
}
