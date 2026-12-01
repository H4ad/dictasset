const representationHeaders = [
  'accept-ranges',
  'content-encoding',
  'content-length',
  'content-range',
  'etag',
  'last-modified',
  'use-as-dictionary',
  'vary',
]

export function copyHeaders(response, set, remove) {
  if (remove) {
    for (const key of representationHeaders) {
      if (!response.headers.has(key)) remove(key)
    }
  }
  for (const [key, value] of response.headers) {
    if (key !== 'set-cookie') set(key, value)
  }
  const cookies = response.headers.getSetCookie()
  if (cookies.length) set('set-cookie', cookies)
}

export function syncRepresentationHeaders(previous, response) {
  for (const key of representationHeaders) {
    if (response.headers.has(key)) previous.set(key, response.headers.get(key))
    else previous.delete(key)
  }
}
