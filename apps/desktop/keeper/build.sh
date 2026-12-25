#!/bin/sh
# Builds the keeper for this computer: apps/desktop/keeper/out/keeper. It needs only a C compiler.
set -eu
cd "$(dirname "$0")"
mkdir -p out
[ "$(uname -s)" != Darwin ] || export MACOSX_DEPLOYMENT_TARGET=12.0
${CC:-cc} -std=c11 -D_GNU_SOURCE -D_DARWIN_C_SOURCE -O2 -fstack-protector-strong -Wall -Wextra -Wpedantic -Wconversion -Wshadow -Wformat=2 \
  -Wwrite-strings -Wcast-qual -Wstrict-prototypes -Wmissing-prototypes -Werror keeper.c -o out/keeper
