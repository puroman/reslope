#!/bin/sh
set -e

data=${RESLOPE_DATA_DIR:=/data}
mkdir -p "$data"
if command -v mountpoint >/dev/null 2>&1 && ! mountpoint -q "$data"; then
  printf '%s\n' "WARN: $data is not a mounted volume — uploads will NOT" \
    "      persist across a redeploy. Mount a persistent volume here (or use S3 storage)." >&2
fi

# Probe the volume with the credentials that will run the server.
uid=$(id -u)
if [ "$uid" = 0 ]; then
  # Only walk the volume when the top level belongs to someone else.
  if [ "$(stat -c %u "$data" 2>/dev/null)" != 1001 ]; then
    chown -R 1001:1001 "$data" 2>/dev/null || :
  fi
fi

run() {
  if [ "$uid" = 0 ]; then
    set -- setpriv --reuid 1001 --regid 1001 --init-groups "$@"
  fi
  exec "$@"
}

if (run sh -c 'probe=$(mktemp "$1/.wtest.XXXXXX") && rm -f "$probe"' sh "$data") 2>/dev/null; then
  run "$@"
  exit 0
elif [ "$uid" = 0 ]; then
  printf '%s\n' "FATAL: $data is not writable by the app user (uid 1001)." \
    "  Likely NFS/shared storage with root_squash. Use node-local (RWO, block)" \
    "  storage for /data, or pre-provision it owned by uid 1001." >&2
else
  printf '%s\n' "FATAL: $data not writable by uid $uid. Set the pod's" \
    "  fsGroup to 1001 on the /data volume, or run the component as root or uid 1001." >&2
fi
exit 1
