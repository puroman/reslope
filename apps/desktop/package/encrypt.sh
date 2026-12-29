#!/usr/bin/env bash
# Actions artifacts are downloadable by anyone who can read the repository.
# Write to a new directory, never alongside the files that must stay private.
set -euo pipefail
: "${RECIPIENT:?Set the DESKTOP_TRANSFER_PUBLIC_KEY repository variable}"
umask 077
GNUPGHOME=$(mktemp -d /tmp/reslope-gpg.XXXXXXXX)
export GNUPGHOME
trap 'rm -rf "$GNUPGHOME"' EXIT
printf '%s\n' "$RECIPIENT" > "$GNUPGHOME/recipient.asc"
mkdir encrypted
for file in "$@"; do
  test -s "$file"
  gpg --batch --no-autostart --compress-algo none --recipient-file "$GNUPGHOME/recipient.asc" \
    --output "encrypted/${file##*/}.gpg" --encrypt -- "$file"
  test -s "encrypted/${file##*/}.gpg"
done
