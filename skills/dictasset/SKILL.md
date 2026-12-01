---
name: dictasset
description: Integrate dictasset into a web asset release and HTTP server, or diagnose why returning browsers receive ordinary assets after a deployment.
---

# Use dictasset

Start with the app's production client output, the source of its previously deployed files, and the server that handles public asset requests. A working setup needs both a build step and a server that negotiates at the original asset URL.

1. Choose one generation step where the final bytes are available. For a Vite app built in GitHub Actions, adapt the [README workflow](../../README.md) and leave the Vite config alone. For other release jobs, use the [CLI or JavaScript API](../../docs/building.md). If the bundler owns the final output, use its [production plugin](../../docs/bundlers.md).
2. Build the first release with empty history and keep a copy of the deployed output, including the manifest and uncompressed assets. For the next build, restore the actual deployed version. The [release action guide](../../docs/action.md) covers GitHub Release assets, Actions caches, and container images. Check that old and current filenames belong to the same asset family. Use the JavaScript identification callback for custom names.
3. Deploy each completed output as a unit. Put the matching [JavaScript adapter](../../docs/serving.md) or [Go handler](../../packages/go/README.md) before the static fallback. Set the public base to the browser-visible URL prefix of the build root. When the proxy strips that prefix, also set the request base to what the handler sees.
4. Verify with two releases containing a changed, eligible asset. Check the first response for `Use-As-Dictionary` and the second manifest for a retained variant. If there is none, inspect the build report for skipped registrations, unmatched history, or insufficient savings. If a variant exists, [use compdict directly](../../docs/verification.md) to decode it and test negotiation at the deployed URL.

The guide links resolve within a dictasset checkout or unpacked npm package. When using a standalone copy of this skill, read the corresponding guides from the installed dictasset package.
