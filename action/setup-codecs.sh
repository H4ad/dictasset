#!/usr/bin/env bash
set -euo pipefail

scratch=$(mktemp -d)
trap 'rm -rf -- "$scratch"' EXIT

dictionary="$scratch/dictionary"
asset="$scratch/asset"
printf 'a previous web asset\n' > "$dictionary"
printf 'a newer web asset\n' > "$asset"

probe_zstd() {
  zstd -q --patch-from="$dictionary" -c "$asset" > "$scratch/zst" || return
  zstd -q -d -D "$dictionary" -c "$scratch/zst" | cmp -s - "$asset"
}

probe_brotli() {
  brotli -D "$dictionary" -c "$asset" > "$scratch/br" || return
  brotli -d -D "$dictionary" -c "$scratch/br" | cmp -s - "$asset"
}

build_brotli() {
  local destination=$1
  local version=1.2.1
  local archive="$scratch/brotli.tar.gz"
  local checksum=98d35d11a78dc453aebb7d10c3748f3f73ff78c8267c0dc697b8631f67bf7e8f

  curl --fail --location --silent --show-error \
    --output "$archive" \
    "https://codeload.github.com/google/brotli/tar.gz/refs/tags/v$version"
  printf '%s  %s\n' "$checksum" "$archive" | sha256sum --check --status
  tar -xzf "$archive" -C "$scratch"

  cmake -S "$scratch/brotli-$version" -B "$scratch/build" \
    -DCMAKE_BUILD_TYPE=Release \
    -DBUILD_SHARED_LIBS=OFF
  cmake --build "$scratch/build" --target brotli --parallel 4

  rm -- "$destination"
  install -m 755 "$scratch/build/brotli" "$destination"
}

if probe_zstd 2>/dev/null && probe_brotli 2>/dev/null; then
  exit 0
fi

if [[ -r /etc/os-release ]]; then
  source /etc/os-release
fi

if [[ ${ID:-} != ubuntu || ${VERSION_ID:-} != 24.04 ]]; then
  echo 'Install zstd >=1.5 and a security-patched Brotli CLI with shared dictionary support.' >&2
  exit 1
fi

as_root=()
if (( EUID != 0 )); then
  as_root=(sudo -n)
fi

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
  build_brotli "$codecs/brotli"
  probe_brotli
fi

printf '%s\n' "$codecs" >> "${GITHUB_PATH:?}"
