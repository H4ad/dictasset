# dictasset

dictasset lets a returning browser download a changed JavaScript or CSS file compressed against the version it already has. On the first visit, your server sends the ordinary asset and advertises it as a dictionary. On a later release, a browser that retained it can request a smaller response at the new asset's URL. [Compression Dictionary Transport (RFC 9842)](https://www.rfc-editor.org/rfc/rfc9842.html)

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

Deploy the whole `web-dist` artifact together. Put a dictasset HTTP adapter in front of your static handler so it can advertise dictionaries and select a matching variant over HTTPS. [JavaScript server setup](docs/serving.md) · [Go middleware](packages/go/README.md)

## Guides

- [Build a release](docs/building.md) with the CLI or JavaScript API. Configure asset names, release history, and savings thresholds.
- [Use a bundler plugin](docs/bundlers.md) to generate variants during the production build.
- [Configure the release action](docs/action.md) with history from GitHub Releases, the Actions cache, or container images.
- [Verify a release](docs/verification.md) by decoding a variant and checking negotiation through your CDN.
- [Use the dictasset agent skill](skills/dictasset/SKILL.md) to integrate the library into an app.
- [Develop and test dictasset](docs/development.md) in a local checkout.
