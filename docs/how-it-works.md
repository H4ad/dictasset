# How dictasset works

Suppose a visitor downloads your editor today. Tomorrow you ship a new version with a small change. Much of the JavaScript is already on that visitor's device, even though the new bundle has a different URL. A dictionary encoder can refer to matching bytes in the old bundle when it compresses the new one. The browser combines the encoded response with its saved copy to recover the exact new bundle.

```mermaid
sequenceDiagram
    participant R as Release build
    participant S as Asset server
    participant B as Browser
    R->>S: Deploy release 1 and its manifest
    B->>S: GET editor-11111111.js
    S-->>B: Ordinary response with Use-As-Dictionary
    Note over B: Retain decoded editor bytes
    Note over R: Compress release 2 against release 1<br/>and verify the decoded bytes
    R->>S: Deploy release 2, manifest and variants
    alt Browser offers the old digest and accepts dcb
        B->>S: GET editor-22222222.js with Available-Dictionary
        S-->>B: Selected dcb variant
        Note over B: Decode with release 1 and execute release 2
    else Browser has no dictionary
        B->>S: GET editor-22222222.js
        S-->>B: Ordinary response
    end
```

## First visit

The first build writes a manifest called `dictasset.json`. For a file such as `/assets/editor-11111111.js`, the default naming rule identifies the family as `assets/editor.js`. If the file meets the size threshold (8192 bytes by default) and its match pattern singles out that file in the build, the manifest records a registration.

When the browser requests this script, the server can send an ordinary gzip response and advertise the script for reuse.

```http
Use-As-Dictionary: match="/assets/editor-*.js", match-dest=("script")
```

A supporting browser can now retain the decoded script as a dictionary for future script requests that match the pattern on that origin. The visitor already needed the script, so registration requires no separate dictionary download.

## Building the next release

The builder takes the finished new assets and the deployed release directories you provide as history. For `/assets/editor-22222222.js`, it looks for a different digest in the same family and checks that the old registration covers the new path and destination. The filename helps it find related assets. The SHA-256 of the old uncompressed bytes identifies the exact dictionary.

For each eligible pair, the builder tries the configured encodings, dictionary Brotli (`dcb`) and dictionary Zstandard (`dcz`) by default. It compares the encoded size, including framing, with the smallest ordinary representation. It considers the original and any gzip or Brotli siblings, estimating gzip size when neither exists. By default a variant must save at least 10%. Before writing it, the builder decodes it with the old bytes and compares the result with the new file byte for byte.

Each retained variant is a file beside the new asset. Its manifest entry records the dictionary digest, encoding, path and size. [Build options and reports](building.md)

## Returning visit

The browser requests the new script at its regular URL. If it retained the old dictionary, it can send its SHA-256 digest in `Available-Dictionary` and list `dcb` or `dcz` in `Accept-Encoding`. The server looks up that digest for this asset, honors the client's encoding preferences and breaks ties by file size. When a dictionary variant wins, it streams the prebuilt bytes with the corresponding `Content-Encoding`. The decoded new response can itself become a dictionary for the next release.

A visitor with an empty cache, an unsupported browser, or an older dictionary the build didn't use can receive the ordinary Brotli, gzip or uncompressed asset that the request permits. Both visitors use the same URL. A CDN must forward the negotiation headers and honor the response's `Vary` fields so each visitor gets bytes they can decode. [Server and CDN setup](serving.md) · [Check a deployed release](verification.md)

For a small example, the repository's Chromium test changes only a version string in a script with a shared 32 KiB payload. In one run, a fresh browser received 19,173 bytes of gzip. Returning browsers received 57 bytes with `dcb` or 74 with `dcz` and executed the same updated script. Your build report shows the savings for your own assets. [Run the browser test](development.md)

## When a visitor skips a release

Suppose a visitor loaded the editor in v1, missed v2, and returns for v3. The browser requests the v3 script directly and offers the digest of its saved v1 script. If the server only has a variant for a different digest, the visitor downloads the whole v3 script with ordinary compression. The v1 dictionary saves **0 additional bytes** on that request. The browser skips v2 entirely.

In this example, all three releases shared a 32 KiB payload. Only the script's version string changed. We measured the v3 response body for a client that accepted both dictionary Brotli and gzip.

| What the server can serve | What the visitor downloads | Bytes saved versus ordinary gzip |
| --- | ---: | ---: |
| A variant for v2 only | 19,168 bytes (full v3 script, gzip) | 0 |
| A matching variant for the visitor's v1 dictionary | 54 bytes (v3 script encoded with `dcb`) | 19,114 |

The exact saving depends on how much of the old script the new one can reuse. Either response can advertise v3 as a dictionary for the visitor's next upgrade.

If you want to cover visitors returning from either v1 or v2, you can pass both saved builds when building v3.

```sh
pnpm exec dictasset build ./dist --previous ./releases/v1 --previous ./releases/v2
```
