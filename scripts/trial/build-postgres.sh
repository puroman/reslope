#!/bin/sh
# Trial: our own PostgreSQL. build-postgres.sh <prefix> ; run in an unpacked source release whose SHA-256 was checked.
# The server needs no extension, no TLS (there is no port) and no ICU (the locale is PostgreSQL's own C.UTF-8).
set -eu
[ "$(uname -s)" = Darwin ] && export MACOSX_DEPLOYMENT_TARGET=12.0
./configure --prefix="$1" --without-icu --without-readline --without-zlib --disable-nls
make -s -j4
make -s install
