# Develop and test dictasset

Run these commands from the repository root. Use Node 22.14 or later, the pnpm version in `package.json`, and Go 1.22 or later. The bundler suite also needs Bun 1.3 or later. Tests that build historical variants use the Brotli CLI (1.1+ with dictionary support) and the Zstandard CLI (1.5+).

```sh
pnpm install --frozen-lockfile
pnpm fmt:check
pnpm lint
pnpm check
```

`pnpm fmt:check` checks JavaScript, TypeScript and Go formatting. Run `pnpm fmt` to apply the formatters. Lint runs Oxlint and `go vet`. The main check runs TypeScript and the Node test suite, including builds, bundlers, HTTP adapters and release action tests.

## Check package consumers and release upgrades

| Command | What it checks |
| --- | --- |
| `pnpm test:package` | Packs the npm tarball, installs it in a temporary project, checks the export files and exercises the CLI and a Fetch handler. |
| `go -C packages/go test -race -tags=interop ./...` | Runs the Go middleware tests, builds releases with the JavaScript CLI and decodes HTTP responses with both codecs. |
| `pnpm test:browser` | Loads two releases in one Chromium profile to exercise a returning visitor, then checks a fresh profile against the same URL. Runs once per dictionary encoding. |

Install the test browser once with `pnpm exec playwright install chromium`. To use a local Chromium installation, set `CHROMIUM_EXECUTABLE` to its executable path before running `pnpm test:browser`.

## Package a release

`pnpm build` type-checks the project and writes an npm tarball under `artifacts` for inspection. Publishing is manual. Go module releases use tags such as `packages/go/v0.1.0`. Consumers of the GitHub Action can pin a reviewed commit. [Release action examples](action.md)
