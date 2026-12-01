# Using the release action

Run the action after bundling, ordinary gzip/Brotli compression and any edits to the emitted files. Package the resulting directory as a unit. A first release writes dictionary advertisements that can benefit returning visitors after the next upgrade.

The action runs on `ubuntu-24.04`, sets up Node 22 and calls the CLI included with the action. It checks both native codecs with a dictionary round trip and installs the Ubuntu packages if needed. Keep preinstalled codecs current with your distribution’s security updates. If the installed Brotli package lacks dictionary support, the action builds Brotli 1.2.1 from a SHA-256-pinned archive in the job’s temporary directory. [Brotli security release](https://github.com/google/brotli/releases/tag/v1.2.1) · [Ubuntu Zstandard package](https://packages.ubuntu.com/noble/zstd)

## Previous build directories

In a release job that has already built the current UI, restore one or more previously deployed build directories alongside it. Supply the directories one per line. A single path may contain spaces. Configure access to this private action for each consuming repository.

```yaml
- name: Prepare dictionary variants
  id: dictionaries
  uses: H4ad/dictasset@<reviewed-commit-sha>
  with:
    out-dir: dist
    previous: |
      artifacts/web-previous
      artifacts/web-older
```

The `manifest` step output is the absolute path to the generated manifest. The packaged release also needs the public assets, ordinary representations and every dictionary variant referenced by the manifest. Keep a separate build directory per release. The builder can reuse the output directory on a retry.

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

## Restore a build from GitHub Releases

Attach the finished web directory to each release as `web-dist.tar.gz`. For example, when upgrading from `v1.0.0` to `v1.1.0`, pass `v1.0.0` as the workflow's `previous_deployed_tag` input. Use the tag actually deployed to this environment. Leave the input empty for the first release.

These steps assume the job runs on the new release tag and has already built `dist`. Replace the deploy command with the one your project uses. Give the job `permissions: { contents: write }` so it can publish the release.

```yaml
- name: Fetch the previous deployed build
  id: history
  if: inputs.previous_deployed_tag != ''
  env:
    GH_TOKEN: ${{ github.token }}
    PREVIOUS_TAG: ${{ inputs.previous_deployed_tag }}
  run: |
    scratch=$(mktemp -d)
    gh release download "$PREVIOUS_TAG" --repo "$GITHUB_REPOSITORY" \
      --pattern web-dist.tar.gz --dir "$scratch"
    mkdir "$scratch/web"
    tar -xzf "$scratch/web-dist.tar.gz" -C "$scratch/web"
    test -f "$scratch/web/dictasset.json"
    echo "path=$scratch/web" >> "$GITHUB_OUTPUT"

- uses: H4ad/dictasset@<reviewed-commit-sha>
  with:
    out-dir: dist
    previous: ${{ steps.history.outputs.path }}

- name: Deploy the finished build
  run: ./scripts/deploy dist

- name: Publish the deployed build with its release
  env:
    GH_TOKEN: ${{ github.token }}
  run: |
    tar -czf "$RUNNER_TEMP/web-dist.tar.gz" -C dist .
    gh release create "$GITHUB_REF_NAME" "$RUNNER_TEMP/web-dist.tar.gz" \
      --repo "$GITHUB_REPOSITORY" --verify-tag --generate-notes
```

To build against several release tags, extract each archive into its own directory and pass all of those directories to `previous`, one per line, as in [Previous build directories](#previous-build-directories).

If your workflow already creates the GitHub Release, attach the archive during that step. Keep the archive for as long as you want to build against that deployment. A failed download or extraction stops the job so a mistyped tag or missing archive is visible. [GitHub CLI release downloads](https://cli.github.com/manual/gh_release_download) · [Creating a release with assets](https://cli.github.com/manual/gh_release_create)

## Restore a build from the Actions cache

Run the deployment workflow with `workflow_dispatch` on a stable branch, such as the default branch, for every release. Cache a snapshot after each successful deploy. Record its run ID and run attempt alongside the deployment. On the next run, pass that pair (for example, `12345678-1`) as the workflow's `previous_deployment` input. Leave the input empty on the first run.

```yaml
- name: Restore the previous deployment
  id: cached
  if: inputs.previous_deployment != ''
  uses: actions/cache/restore@v4
  with:
    path: web-history.tar
    key: web-prod-v1-${{ inputs.previous_deployment }}

- name: Unpack the cached build
  id: history
  if: steps.cached.outputs.cache-hit == 'true'
  run: |
    previous=$(mktemp -d)
    tar -xf web-history.tar -C "$previous"
    test -f "$previous/dictasset.json"
    echo "path=$previous" >> "$GITHUB_OUTPUT"

- uses: H4ad/dictasset@<reviewed-commit-sha>
  with:
    out-dir: dist
    previous: ${{ steps.history.outputs.path }}

- name: Deploy the finished build
  run: ./scripts/deploy dist

- name: Snapshot this deployment
  run: tar -cf web-history.tar -C dist .

- name: Save the deployed build for a future run
  uses: actions/cache/save@v4
  with:
    path: web-history.tar
    key: web-prod-v1-${{ github.run_id }}-${{ github.run_attempt }}
```

On a cache miss the unpack step is skipped. The action receives empty history and generates registrations for the next release. On an exact hit the old files go into a fresh directory outside `dist`. Saving replaces the local archive with the current files and uses a new key, including on reruns. Use a separate key prefix for each app and environment.

GitHub can evict caches under its retention and storage limits, and a run on one tag cannot restore a cache saved under a different tag. Use release assets for tag-to-tag history or when you need history to outlive cache eviction. [GitHub Actions cache scope and retention](https://docs.github.com/en/actions/reference/workflows-and-actions/dependency-caching)

## Previous image releases

For container-based releases, supply the image repository and the absolute location of the deployed web directory inside it. Check out tags before this step, for example with `fetch-depth: 0` on the checkout action. Use a workflow variable to opt in if the release pipeline needs a staged rollout.

```yaml
- name: Prepare web release
  if: vars.WEB_DICTIONARIES == 'on'
  uses: H4ad/dictasset@<reviewed-commit-sha>
  with:
    out-dir: frontend/build
    image: example/web
    image-path: /etc/example/web
    history-count: 2
```

On a `v2.0.0-rc.1` release the action selects the two highest stable `vX.Y.Z` tags strictly below `v2.0.0`. It uses the release tag ref or the tag at HEAD. Supply `release-tag` explicitly for other workflows. Choose a different `history-count` to change the number of stable tags considered.

To pin historical images yourself, supply `previous-images` as newline-separated references, including tags or SHA-256 digests, together with `image-path`. Local builds, explicit image references and discovered tags can be combined. Docker creates a stopped container, copies the exact web directory, then removes the container and its anonymous volumes. Registry access uses the runner's existing Docker login.

An unavailable prior directory, tag, image or image path produces a warning. Remaining history still participates. An invalid manifest, mismatched historical digest, encoder failure or verification error fails the job. With zero usable history the action still emits a manifest for the first release.

`encodings`, `min-size`, `min-savings` and `concurrency` have the same meanings as the CLI options. The defaults enable both codecs, advertise assets of at least 8192 bytes, and require a 10 percent saving. For custom filename identification, invoke the JavaScript build API in your release script.

Set `report` to a JSON file path outside the release directories to capture skipped registrations, rejected variants, per-encoding wire savings and the storage added by the manifest and sidecars.
