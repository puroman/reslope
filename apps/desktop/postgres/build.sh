#!/bin/sh
# Builds the PostgreSQL that the desktop app will carry, from the official source, and packs only what the app needs.
# The result is apps/desktop/postgres/out/postgresql-<version>-<system>-<processor>.tar.xz with its SHA-256 beside it.
# It needs a C compiler, make, bison, flex, perl, curl and xz. It installs nothing on this computer.
# No pipes here: sh sees only the last command of one fail.
set -eu
version=18.7
# From https://ftp.postgresql.org/pub/source/v18.7/postgresql-18.7.tar.bz2.sha256
sha256=441dfae4280cae3e0425e5f876f80559fb0731c140f1aae22b3e5a54d0411bfd

here=$(cd "$(dirname "$0")" && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
case $(uname -s) in
  Darwin) system=darwin library=dylib libpq=libpq.5.dylib ;;
  Linux) system=linux library=so libpq=libpq.so.5 ;;
  *) echo "No build for $(uname -s)" >&2; exit 1 ;;
esac
case $(uname -m) in
  arm64 | aarch64) processor=arm64 ;;
  x86_64) processor=x64 ;;
  *) echo "No build for $(uname -m)" >&2; exit 1 ;;
esac
sum() { if [ $system = darwin ]; then shasum -a 256 "$@"; else sha256sum "$@"; fi; }

cd "$work"
curl -fsSL --retry 3 -o source.tar.bz2 "https://ftp.postgresql.org/pub/source/v$version/postgresql-$version.tar.bz2"
echo "$sha256  source.tar.bz2" > source.sha256
sum -c source.sha256
tar xjf source.tar.bz2
cd "postgresql-$version"

# There is no port, so no TLS. The locale is PostgreSQL's own C.UTF-8, so no ICU: an update of the system cannot break an index.
# The prefix is only a name. PostgreSQL finds its files from the place of its program, and initdb finds libpq from there too.
if [ $system = darwin ]; then export MACOSX_DEPLOYMENT_TARGET=12.0; else export LDFLAGS_EX="-Wl,-rpath,'\$\$ORIGIN/../lib'"; fi
./configure --prefix=/reslope --disable-rpath --without-icu --without-readline --without-zlib --disable-nls > "$work/configure.log" ||
  { tail -n 40 "$work/configure.log" >&2; exit 1; }
make -s -j"$(getconf _NPROCESSORS_ONLN)" > "$work/make.log" 2>&1 || { tail -n 40 "$work/make.log" >&2; exit 1; }
make -s install DESTDIR="$work/all" > "$work/install.log" 2>&1 || { tail -n 40 "$work/install.log" >&2; exit 1; }

name=postgresql-$version-$system-$processor
to=$work/$name
mkdir -p "$to"
cd "$work/all/reslope"
# -L: libpq is a link to the file with the full version.
tar chf "$work/files.tar" bin/postgres bin/initdb "lib/$libpq" "lib/postgresql/plpgsql.$library" "lib/postgresql/dict_snowball.$library" share/postgresql/postgres.bki \
  share/postgresql/postgresql.conf.sample share/postgresql/pg_hba.conf.sample share/postgresql/pg_ident.conf.sample \
  share/postgresql/information_schema.sql share/postgresql/snowball_create.sql share/postgresql/system_constraints.sql \
  share/postgresql/system_functions.sql share/postgresql/system_views.sql share/postgresql/sql_features.txt share/postgresql/errcodes.txt \
  share/postgresql/timezone share/postgresql/timezonesets share/postgresql/tsearch_data \
  share/postgresql/extension/plpgsql.control share/postgresql/extension/plpgsql--1.0.sql
tar xf "$work/files.tar" -C "$to"
cd "$to"
for file in bin/postgres bin/initdb "lib/$libpq" "lib/postgresql/plpgsql.$library" "lib/postgresql/dict_snowball.$library"; do
  if [ $system = linux ]; then strip --strip-unneeded "$file"; continue; fi
  strip -x "$file"
  case $file in
    lib/libpq*) install_name_tool -id "@rpath/$libpq" "$file" ;;
    bin/*) install_name_tool -change "/reslope/lib/$libpq" "@executable_path/../lib/$libpq" "$file" ;;
  esac
  # For this computer only. The release signs all of them again.
  codesign --force --sign - "$file"
done

# The licences: PostgreSQL's, three that have a file, and the notices that are only in the source of what was compiled.
{
  cat "$work/postgresql-$version/COPYRIGHT"
  printf '\n----\nWord stemming, from the Snowball project:\n\n'; cat "$here/snowball-license.txt"
  printf '\n----\nTables of characters, made from the data of Unicode:\n\n'; cat "$here/unicode-license.txt"
  printf '\n----\n'; cat "$work/postgresql-$version/src/backend/regex/COPYRIGHT"
  cd "$work/postgresql-$version"
  find src/backend src/common src/include src/interfaces/libpq src/pl/plpgsql src/port src/timezone -name '*.[ch]' ! -path '*/regex/*' > "$work/sources"
  LC_ALL=C sort -o "$work/sources" "$work/sources"
  xargs perl -0777 -ne '
    for (m{/\*.*?\*/}gs) {
      next unless /Redistribution and use|Permission is hereby granted|Permission to use, copy/;
      s{^/\*+[-\s]*|\s*\*+/$}{}g; s/^[ \t]*\*?[ \t]?//gm; s/\s+$//;
      (my $same = $_) =~ s/\W+//g;
      print "\n----\nFrom $ARGV:\n\n$_\n" unless $seen{lc $same}++;
    }' < "$work/sources"
} > "$to/LICENSE.txt"

cd "$work"
tar cf "$name.tar" "$name"
xz -9e "$name.tar"
mkdir -p "$here/out"
cd "$here/out"
# Also those of earlier versions.
rm -f postgresql-*-$system-$processor.tar.xz*
mv "$work/$name.tar.xz" .
sum "$name.tar.xz" > "$name.tar.xz.sha256"
cat "$name.tar.xz.sha256"
