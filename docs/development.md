# Develop and test dictasset

Run these commands from the repository root. Use Node 22.14 or later, the pnpm version in `package.json`, and Go 1.22 or later. The bundler suite also needs Bun 1.3 or later. Tests that build historical variants use the patched Brotli CLI described in the [build guide](building.md) and the Zstandard CLI (1.5+).

```sh
pnpm install --frozen-lockfile
pnpm fmt:check
pnpm lint
pnpm check
```

`pnpm fmt` formats JavaScript, TypeScript, project configuration and Go. Use `pnpm fmt:check` for a read-only check. Oxlint enforces braces and blank lines after conditionals, and `pnpm lint` also runs `go vet`. The main check runs TypeScript and the Node test suite, including builds, bundlers, HTTP adapters and release action tests.

The private Farm fixture builds both releases with the real compiler. Run `pnpm audit --prod` for the package and `pnpm -C tests/fixtures/farm audit` for the compiler. Farm 2.0.1 uses Zod 3 to validate local configuration and plugin definitions. Use trusted build configuration with Farm. Its Zod advisory remains visible in the fixture audit until Farm supports a patched validator. [Zod security advisory](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5)

## Check package consumers and release upgrades

| Command | What it checks |
| --- | --- |
| `pnpm test:package` | Packs the npm tarball, installs it in a temporary project, checks the export files and exercises the CLI and a Fetch handler. |
| `go -C packages/go test -race -tags=interop ./...` | Runs the Go middleware tests, builds releases with the JavaScript CLI and decodes HTTP responses with both codecs. |
| `pnpm test:browser` | Loads two releases in one Chromium profile to exercise a returning visitor, then checks a fresh profile against the same URL. Runs once per dictionary encoding. |

Install the test browser once with `pnpm exec playwright install chromium`. To use a local Chromium installation, set `CHROMIUM_EXECUTABLE` to its executable path before running `pnpm test:browser`.

## Publish a release

Release Please uses Conventional Commits such as `feat:` and `fix:` on `master` to maintain a draft release PR. Review the proposed versions and changelogs, mark the PR ready, and merge it when you want to release. A root release creates a GitHub Release tagged `vX.Y.Z` and publishes that version of `dictasset` to npm. The Go module has independent tags such as `packages/go/v0.1.0`. GitHub Action consumers can pin the commit behind a root release tag. [Release action examples](action.md)

### Set up the first release

1. In the repository’s GitHub Actions settings, enable “Allow GitHub Actions to create and approve pull requests.” [Release Please workflow permissions](https://github.com/googleapis/release-please-action#workflow-permissions)
2. If `dictasset` is new on npm, sign in with a maintainer account that has 2FA enabled. With npm 11.15 or later, run `npm stage publish` from the package root to create the public `0.0.0-stage` placeholder. Find the stage ID with `npm stage list dictasset` and reject it with `npm stage reject <stage-id>` to free the version for the workflow. [npm staged publishing](https://docs.npmjs.com/staged-publishing/)
3. In the npm package’s trusted publisher settings, select GitHub Actions, enter owner `H4ad`, repository `dictasset`, workflow filename `release.yml`, and allow direct publishing. Leave the environment empty. Merge the release PR within two days of configuring the publisher so npm can validate it. npm generates provenance when the source repository is public. [npm trusted publishing](https://docs.npmjs.com/trusted-publishers/)

Run `pnpm build` to type-check and inspect the tarball locally, or `pnpm test:package` to install and exercise it. If publishing fails after GitHub creates the release, fix the cause and choose **Re-run failed jobs** on that release workflow run.
