# dictasset

dictasset lets a returning browser download a changed JavaScript or CSS file compressed against the version it already has. On the first visit, your server sends the ordinary asset and advertises it as a dictionary. On a later release, a browser that retained it can request a smaller response at the new asset's URL. [How dictasset works](docs/how-it-works.md)

## Build a Vite site with GitHub Actions

This workflow assumes an npm-based Vite app whose build writes to `dist`. The release action runs after Vite and supplies the codecs. Keep your existing Vite config. Leave the run ID empty for the first build. For an upgrade, enter the ID of the run in this repository that produced the deployed `web-dist` artifact.

```yaml
name: Build web release
on:
  workflow_dispatch:
    inputs:
      previous_run:
        description: Run ID of the previously deployed web release
        type: string
        required: false

permissions:
  contents: read
  actions: read

jobs:
  build:
    runs-on: ubuntu-24.04
    steps:
      - uses: actions/checkout@v6
      - uses: actions/setup-node@v6
        with:
          node-version: 22
      - run: npm ci
      - run: npm run build

      - uses: actions/download-artifact@v8
        if: inputs.previous_run != ''
        with:
          name: web-dist
          path: previous-dist
          run-id: ${{ inputs.previous_run }}
          github-token: ${{ github.token }}

      - uses: H4ad/dictasset@f5778b2d344c0637d3782d8d8e5c596e68c69e72
        with:
          out-dir: dist
          previous: ${{ inputs.previous_run && 'previous-dist' || '' }}

      - uses: actions/upload-artifact@v7
        with:
          name: web-dist
          path: dist/
          include-hidden-files: true
```

Deploy the whole `web-dist` artifact together. Put a dictasset HTTP adapter in front of your static handler so it can advertise dictionaries and select a matching variant over HTTPS.

## Guides

- [Build a release](docs/building.md) with the CLI or JavaScript API. Configure asset names, release history, and savings thresholds.
- [Use a bundler plugin](docs/bundlers.md) to generate variants during the production build. The examples use [`PREVIOUS_BUILD`](docs/bundlers.md#what-to-set-previous_build-to) for the directory containing the previous deployment’s assets.
- Serve the build with a [JavaScript HTTP adapter](docs/serving.md) or [Go middleware](packages/go/README.md).
- [Configure the release action](docs/action.md) with history from GitHub Releases, the Actions cache, or container images.
- [Verify a release](docs/verification.md) by decoding a variant and checking negotiation through your CDN.
- [Use the dictasset agent skill](skills/dictasset/SKILL.md) to integrate the library into an app.
- [Develop and test dictasset](docs/development.md) in a local checkout.

## Further reading

- Cloudflare walks through two deployments of a JavaScript bundle where only a small configuration block changes. Its demo shows why retaining the old bundle can save a returning visitor most of the download. [Cloudflare’s shared dictionary demo](https://blog.cloudflare.com/shared-dictionaries/)
- Google Search used a separate dictionary for results pages. Across Chrome users, including first visits, HTML responses averaged 23% fewer bytes than with standard Brotli. [Google Search case study](https://developer.chrome.com/blog/search-compression-dictionaries)
- MDN explains how browsers store dictionaries and select them for later requests. [MDN’s HTTP guide](https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/Compression_dictionary_transport) · [Protocol specification (RFC 9842)](https://www.rfc-editor.org/rfc/rfc9842.html)
