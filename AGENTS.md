# Working on dictasset

dictasset builds compression dictionaries for versioned web assets. The JavaScript builder writes a manifest and sidecar files. The JavaScript and Go servers both read that manifest, so a format change affects both readers.

## Write readable code

- In JavaScript and TypeScript, brace every branch and loop, including a guard that only returns, throws or continues. Put the body on its own line. Leave one blank line after a completed `if` or `if/else` when another statement follows in the same block.
- Group lines that do one thing. Separate validation, filesystem work and result construction with a blank line when a function moves between them. In tests, make fixture setup, the call under test and its assertions easy to pick out.
- Give intermediate values names that explain what they hold. Expand nested ternaries and callbacks that combine filtering, transformation and side effects. A short direct expression is fine when it reads clearly.
- Use the same care in Go and shell. Leave space between Go functions and between stages within them. Put shell branch bodies on separate lines and split long commands at argument boundaries.
- Keep comments that explain a protocol requirement, a platform constraint or why the order matters. Keep relative ESM imports explicit, including the `.js` extension.

This loop skips small assets and keeps the encoding step at the loop’s top indentation level.

```js
for (const asset of assets) {
  if (asset.size < minSize) {
    continue
  }

  await encode(asset)
}
```

Oxfmt targets 90 columns, with two spaces, single quotes and no statement semicolons. Put the first property of a substantial object literal on a new line to keep it expanded. Oxlint checks braces and spacing after conditionals. Use gofmt for Go.

## Find the relevant code

| Change | Start here |
| --- | --- |
| Asset discovery, encoding, manifests or the CLI | [Builder](src/build/), [CLI](src/cli.js), [build guide](docs/building.md) |
| Bundler integration | [Plugins](src/plugins/), [bundler guide](docs/bundlers.md) |
| HTTP negotiation, registration or fallback | [JavaScript adapters](src/http/), [Go module](packages/go/), [serving guide](docs/serving.md) |
| Consumer builds in GitHub Actions | [Composite action](action.yml), [action scripts](action/), [action guide](docs/action.md) |
| Publishing dictasset | [Release workflow](.github/workflows/release.yml), [maintainer guide](docs/development.md#publish-a-release) |

## Change and review

- Start with the public entry point and a test that exercises it. Keep framework wrappers small and put shared behavior in the builder or HTTP layer that owns it.
- For a public API change, check the [package exports](package.json), [type declarations](types/), [consumer tests](tests/) and the relevant guide together. Search for callers, string-based plugin names and dynamic imports before renaming an entry point.
- When fixing behavior, reproduce it through the affected entry point and add coverage if the existing tests miss it. Review the final diff for changed defaults, response headers and emitted bytes wherever those are part of the contract.
- Format readable source and test setup. Preserve fixture bytes when a test measures compression, checks a digest or compares a decoded response.

## Verify

Run `pnpm fmt` to apply layout changes. Run `pnpm fmt:check`, `pnpm lint` and `pnpm check` to check formatting, lint, public types and the Node test suite. For a targeted style fix, use `pnpm exec oxlint --fix <files>` and then format the files with Oxfmt.

Use `pnpm test:package` for export or packaging changes, and `go -C packages/go test -race -tags=interop ./...` when the Go reader or manifest changes. For browser negotiation, run `pnpm test:browser`. The [development guide](docs/development.md) lists the required tools and browser setup.
