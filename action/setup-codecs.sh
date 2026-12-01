#!/usr/bin/env bash
set -euo pipefail
scratch=$(mktemp -d)
trap 'rm -rf -- "$scratch"' EXIT
printf 'a previous web asset\n' > "$scratch/dictionary"
printf 'a newer web asset\n' > "$scratch/asset"

probe_zstd() {
  zstd -q --patch-from="$scratch/dictionary" -c "$scratch/asset" > "$scratch/zst" &&
    zstd -q -d -D "$scratch/dictionary" -c "$scratch/zst" | cmp -s - "$scratch/asset"
}

probe_brotli() {
  brotli -D "$scratch/dictionary" -c "$scratch/asset" > "$scratch/br" &&
    brotli -d -D "$scratch/dictionary" -c "$scratch/br" | cmp -s - "$scratch/asset"
}

if probe_zstd 2>/dev/null && probe_brotli 2>/dev/null; then exit 0; fi
if [[ -r /etc/os-release ]]; then source /etc/os-release; fi
if [[ ${ID:-} != ubuntu || ${VERSION_ID:-} != 24.04 ]]; then
  echo 'Install zstd >=1.5 and brotli >=1.1 with shared dictionary support.' >&2
  exit 1
fi
as_root=()
if (( EUID != 0 )); then as_root=(sudo -n); fi
"${as_root[@]}" apt-get -qq update
"${as_root[@]}" apt-get -qq install -y --no-install-recommends brotli zstd
# Expose only the codec commands. Adding /usr/bin to GITHUB_PATH could
# accidentally replace the Node runtime selected by setup-node.
codecs=$(mktemp -d "${RUNNER_TEMP:?}/dictasset-codecs-XXXXXX")
ln -s /usr/bin/zstd "$codecs/zstd"
ln -s /usr/bin/brotli "$codecs/brotli"
export PATH="$codecs:$PATH"
probe_zstd
if ! probe_brotli 2>/dev/null; then
  curl --fail --location --silent --show-error \
    https://codeload.github.com/google/brotli/tar.gz/refs/tags/v1.1.0 -o "$scratch/brotli.tar.gz"
  printf 'e720a6ca29428b803f4ad165371771f5398faba397edf6778837a18599ea13ff  %s\n' "$scratch/brotli.tar.gz" | sha256sum --check --status
  tar -xzf "$scratch/brotli.tar.gz" -C "$scratch"
  cmake -S "$scratch/brotli-1.1.0" -B "$scratch/build" -DCMAKE_BUILD_TYPE=Release -DBUILD_SHARED_LIBS=OFF
  cmake --build "$scratch/build" --target brotli --parallel 4
  rm -- "$codecs/brotli"
  install -m 755 "$scratch/build/brotli" "$codecs/brotli"
  probe_brotli
fi
printf '%s\n' "$codecs" >> "${GITHUB_PATH:?}"
