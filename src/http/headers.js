export const representationHeaders = [
  'accept-ranges',
  'content-encoding',
  'content-language',
  'content-length',
  'content-location',
  'content-range',
  'content-type',
  'etag',
  'last-modified',
  'use-as-dictionary',
]
const managedHeaders = [...representationHeaders, 'vary']

export function emptyNegotiationResponse(status, headers) {
  for (const key of representationHeaders) {
    headers.delete(key)
  }

  return new Response(null, { status, headers })
}

export function copyHeaders(response, set, remove) {
  if (remove) {
    for (const key of managedHeaders) {
      if (!response.headers.has(key)) {
        remove(key)
      }
    }
  }

  for (const [key, value] of response.headers) {
    if (key !== 'set-cookie') {
      set(key, value)
    }
  }

  const cookies = response.headers.getSetCookie()
  if (cookies.length) {
    set('set-cookie', cookies)
  }
}

export function syncRepresentationHeaders(previous, response) {
  for (const key of managedHeaders) {
    if (response.headers.has(key)) {
      previous.set(key, response.headers.get(key))
    } else {
      previous.delete(key)
    }
  }
}
