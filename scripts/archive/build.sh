#!/bin/sh
# Builds dist-archive/reader. Needs a C compiler and libarchive with its headers (Homebrew on macOS).
set -eu
if [ "$(uname -s)" = Darwin ]; then
  libarchive="$(brew --prefix libarchive)"
  set -- -I"$libarchive/include" -L"$libarchive/lib"
else
  set --
fi
mkdir -p dist-archive
cc -O2 -Wall -Wextra "$@" scripts/archive/reader.c -larchive -o dist-archive/reader
