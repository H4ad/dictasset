#!/bin/sh
set -eu

cd "$(dirname "$0")/../packages/go"
unformatted=$(gofmt -l .)

if [ -n "$unformatted" ]; then
  printf 'Run gofmt -w on the following Go files:\n%s\n' "$unformatted" >&2
  exit 1
fi
