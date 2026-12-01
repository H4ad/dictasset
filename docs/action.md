# Using the release action

Run the action after bundling, ordinary gzip/Brotli compression and any edits to the emitted files. Package the resulting directory as a unit. A first release writes dictionary advertisements that can benefit returning visitors after the next upgrade.

The action runs on `ubuntu-24.04`, sets up Node 22 and calls the CLI included with the action. It checks both native codecs with a dictionary round trip and installs the Ubuntu packages if needed. Ubuntu 24.04 provides Brotli 1.1 and Zstandard 1.5. If the installed Brotli package lacks dictionary support, the action builds a SHA-256-pinned upstream release into the job's temporary directory. [Ubuntu Brotli package](https://packages.ubuntu.com/noble/brotli) · [Ubuntu Zstandard package](https://packages.ubuntu.com/noble/zstd)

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
