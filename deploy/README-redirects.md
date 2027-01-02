# Home-domain redirects for reslope.space and rslp.io

Temporary 302 redirects from `reslope.space`, `www.reslope.space`, `rslp.io` and `www.rslp.io`
to `https://reslope.dev`, preserving the path and query. There are no wildcard records or wildcard site blocks.

## Where the configuration lives

- Droplet: `reslope-origin`, `159.65.16.211`.
- Caddyfile: `/opt/reslope/deploy/Caddyfile`, mounted read-only into `reslope-caddy` as `/etc/caddy/Caddyfile`.
  Compose files: `/opt/reslope/docker-compose.yml`, `compose/postgres.yml`, `compose/caddy.yml`.
  Certificates: `/opt/reslope/caddy`.
- `/opt/reslope` is a Git checkout of `puroman/reslope` on `main`. The redirect blocks are tracked in
  [deploy/Caddyfile](Caddyfile).
- Access from Fin's box: `ssh -i ~/.ssh/fin_reslope_origin root@159.65.16.211`, used by the script when that key exists. Fallback: `/home/box/bin/vps_ssh.py` to `thebeast2` as root, then `su - t3code`,
  then SSH to `root@159.65.16.211` with `t3code`'s key.
- The [operator script](reslope-redirects.py) and this runbook live in `deploy/`.
- Initial backups: `/workspace/reslope-redirects/backup/` and
  `/opt/reslope/deploy/Caddyfile.bak-20270101-234229`.
  The full original `rslp.io` zone is saved in
  `/workspace/reslope-redirects/backup/rslp.io.dns.20270101-235718.json` and
  `/workspace/reslope-redirects/backup/rslp.io.dns.run-20270101-235736.json`.
  Its original DNS was apex A `2.57.91.91` (TTL 60) and `www` CNAME `rslp.io` (TTL 300).

## Apply

Run from the repository root on Fin's box with `SPACESHIP_API_KEY` and `SPACESHIP_API_SECRET` in the environment.
Also set `HOSTINGER_API_TOKEN` to update `rslp.io`. Never put these values in files committed to Git.

```sh
export RESLOPE_REDIRECT_BACKUP=/workspace/reslope-redirects/backup
python3 deploy/reslope-redirects.py apply            # dry run
python3 deploy/reslope-redirects.py apply --apply    # idempotent; configures Caddy before DNS
```

The script writes the Caddyfile in place so the single-file bind mount keeps seeing it.
It validates the config and reloads Caddy gracefully. It does not restart containers.
DNS changes are limited to the four hostnames:

- Spaceship `reslope.space`: A `@` and A `www` → `159.65.16.211`, TTL 300.
- Hostinger `rslp.io`: A `@` and A `www` → `159.65.16.211`, replacing the parking A record and `www` CNAME.
  The null MX and SPF TXT remain unchanged.

If a step fails during apply, the script rolls back the changes made by that run.

## Verify

```sh
for h in reslope.space www.reslope.space rslp.io www.rslp.io; do
  curl -sI "http://$h"
  curl -sI "https://$h"
done
dig zz-test-123.reslope.space
dig zz-test-123.rslp.io
curl -sI https://origin.reslope.space/
```

Each redirect should return 302 with `Location: https://reslope.dev/`. HTTPS must verify without errors.
The random subdomains should return NXDOMAIN, and origin should return 200.

## Persistence across upgrades

With `RESLOPE_SITES=on`, Caddy reads a generated file and not the bundled Caddyfile. Copy the four blocks into
`deploy/extra.caddy` before turning Sites on.

The bundled Caddyfile includes these four hostnames for every installation that uses it.
The explicit HTTP addresses keep Caddy from returning a permanent 308 before the 302.
After an upgrade, compare the host file with the container copy and repeat the checks above.
Git can replace the inode of a single-file bind mount. If the copies differ, recreate the
Caddy container with the deployment's Compose settings to pick up the new mount.

## Roll back

```sh
export RESLOPE_REDIRECT_BACKUP=/workspace/reslope-redirects/backup
python3 deploy/reslope-redirects.py rollback           # dry run
python3 deploy/reslope-redirects.py rollback --apply   # restores DNS, then removes the redirect blocks
```

This removes only the two added `reslope.space` A records.
For `rslp.io`, it restores the first saved Hostinger backup, so it needs `HOSTINGER_API_TOKEN`
if that domain was changed. Keep that backup alongside copies of the script if rolling back from another location.
DNSSEC is not changed.

## Status

All four hostnames are live, verified at 00:02 GMT on 2 Jan 2027.
HTTP and HTTPS requests to each return 302 to `https://reslope.dev/`, and Caddy has valid
Let's Encrypt certificates for all four.
Hostinger `rslp.io` records are managed individually through
`https://developers.hostinger.com/api/dns/v1/zones/rslp.io`.
The null MX, SPF TXT and `_dmarc` TXT records were preserved.

If certificates are delayed because Caddy is waiting between retries, validate the config and force a
graceful reload after DNS has propagated:
`docker exec reslope-caddy caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile --force`.

## Restore only rslp.io DNS

From the box, with `HOSTINGER_API_TOKEN` set, the following restores only the original apex and
`www` records of `rslp.io`, leaving `reslope.space` and Caddy unchanged:

```sh
python3 - <<'PYTHON'
import json, runpy
redirects = runpy.run_path("deploy/reslope-redirects.py")
with open("/workspace/reslope-redirects/backup/rslp.io.dns.20270101-235718.json") as backup:
    redirects["restore_hostinger"](json.load(backup))
PYTHON
```

Some resolvers cache previous negative DNS responses. The `reslope.space` zone's negative TTL is
3600 seconds. To check through public DNS without waiting:
`curl -sI --doh-url https://1.1.1.1/dns-query https://reslope.space`,
or use `--resolve host:443:159.65.16.211` (HTTPS verification remains enabled).
