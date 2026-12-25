#!/bin/sh
# Builds the archive reader of scripts/archive for the desktop app: apps/desktop/parts/dist/reader, and beside it the licences of what is in it.
# macOS has libarchive, and Apple updates it. Only its headers are missing there, so they come from the release below.
# On Linux it is linked in, with the three libraries it needs, so the reader is one file that asks only for the C library. A copy of
# Debian's would bring seven more, ICU among them, for what the reader never opens, and not every distribution installs it.
# It needs a C compiler and curl, on Linux also Debian or Ubuntu with make, zlib1g-dev, libbz2-dev and liblzma-dev. No pipes here: sh sees only the last command of one fail.
set -eu
version=3.8.12
# From https://github.com/libarchive/libarchive/releases/tag/v3.8.12
sha256=eee4c0cd98fd69ca77fa1d8aaca8fc5ecbb93551f3f577ab4fa81cee86faa950

here=$(cd "$(dirname "$0")" && pwd)
source=$here/../../../scripts/archive/reader.c
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
cd "$work"
curl -fsSL --retry 3 -o source.tar.xz "https://github.com/libarchive/libarchive/releases/download/v$version/libarchive-$version.tar.xz"
echo "$sha256  source.tar.xz" > source.sha256
if [ "$(uname -s)" = Darwin ]; then shasum -a 256 -c source.sha256; else sha256sum -c source.sha256; fi
tar xJf source.tar.xz
cd "libarchive-$version"

if [ "$(uname -s)" = Darwin ]; then
  cc -O2 -Wall -Wextra -mmacosx-version-min=13.0 -Ilibarchive "$source" -larchive -o "$work/reader"
  : > "$work/reader.txt"
else
  ./configure --disable-shared --disable-bsdtar --disable-bsdcat --disable-bsdcpio --disable-bsdunzip --disable-acl --disable-xattr --without-xml2 --without-expat \
    --without-openssl --without-nettle --without-mbedtls --without-libb2 --without-lz4 --without-zstd > "$work/build.log" 2>&1 || { tail -n 40 "$work/build.log" >&2; exit 1; }
  make -s -j"$(getconf _NPROCESSORS_ONLN)" libarchive.la > "$work/build.log" 2>&1 || { tail -n 40 "$work/build.log" >&2; exit 1; }
  cc -O2 -Wall -Wextra -Ilibarchive "$source" .libs/libarchive.a -Wl,-Bstatic -lz -lbz2 -llzma -Wl,-Bdynamic -o "$work/reader"
  strip "$work/reader"
  for name in COPYING /usr/share/doc/zlib1g-dev/copyright /usr/share/doc/libbz2-dev/copyright /usr/share/doc/liblzma-dev/copyright; do
    printf '%s\n\n' "In the archive reader: $name"
    cat "$name"
    printf '\n----\n'
  done > "$work/reader.txt"
fi
mkdir -p "$here/dist"
mv "$work/reader" "$work/reader.txt" "$here/dist/"
