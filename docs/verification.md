# Verify a release

Use `compdict inspect` to check a built variant on disk and `compdict validate` to check what your server or CDN delivers. Both examples use the standalone [compdict CLI](https://github.com/pmeenan/compdict/blob/main/docs/cli.md).

## Inspect a built variant

Start with a current release built against at least one previous release. List its retained variants with `jq`. Set `CURRENT` to the current build directory.

```sh
jq -r '.assets[] | .path as $asset | .variants[] |
  [$asset, .encoding, .path, .dictionary] | @tsv' "$CURRENT/dictasset.json"
```

Choose one row and use it to set these shell variables.

| Variable | Value |
| --- | --- |
| `CURRENT_ASSET` | Full path to the uncompressed asset in the first column, under `$CURRENT`. |
| `VARIANT` | Full path to the encoded file in the third column, also under `$CURRENT`. |
| `PREVIOUS_ASSET` | Full path to the uncompressed asset in the previous release whose SHA-256 matches the fourth column. In a previous manifest, look for that digest in `assets[].sha256`. |

```sh
npx compdict@0.1.1 inspect "$VARIANT" --dictionary "$PREVIOUS_ASSET" --expect "$CURRENT_ASSET"
```

This checks the embedded dictionary digest and compares the decoded bytes with the current asset. An empty list is expected for a first release. If a later release has no variants, check the build report for unmatched assets or insufficient savings. [Build a release](building.md)

## Check the deployed asset

Set `CURRENT_URL` and `PREVIOUS_URL` to the public URLs of the same two uncompressed assets. Both URLs must still be reachable for this check. Use the encoding from the second column (`dcb` in this example).

```sh
npx compdict@0.1.1 validate "$CURRENT_URL" --dictionary "$PREVIOUS_URL" \
  --dictionary-file "$PREVIOUS_ASSET" --encoding dcb --expect "$CURRENT_ASSET"
```

The checker fetches the previous asset, compares its decoded bytes with the local dictionary, then offers that dictionary when requesting the current asset. Check the report for the negotiated `Content-Encoding` and the decoded-byte comparison. If the local check passes and the deployed check fails, compare the CDN's response with the origin's, including `Use-As-Dictionary` on the previous asset and `Vary` on the current one. [Serve a release](serving.md)
