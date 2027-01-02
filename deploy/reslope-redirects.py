#!/usr/bin/env python3
"""Apply or roll back temporary home-domain redirects to https://reslope.dev.

Run on Fin's box, which has /home/box/bin/vps_ssh.py. Default is a dry run.
Required: SPACESHIP_API_KEY, SPACESHIP_API_SECRET.
Optional: HOSTINGER_API_TOKEN. Without it, rslp.io DNS is left unchanged.
"""
import argparse, base64, datetime, difflib, json, os, pathlib, shlex, subprocess, sys
import urllib.error, urllib.request

IP = "159.65.16.211"
CADDY = "/opt/reslope/deploy/Caddyfile"
BLOCKS = [
    ("reslope.space", "www.reslope.space"),
    ("rslp.io", "www.rslp.io"),
]
REDIRECT = "\n".join(
    ", ".join([a, b, "http://" + a, "http://" + b])
    + " {\n\tredir https://reslope.dev{uri} 302\n}\n"
    for a, b in BLOCKS
)
HERE = pathlib.Path(__file__).resolve().parent
BACKUP = pathlib.Path(os.environ.get("RESLOPE_REDIRECT_BACKUP", str(HERE / "backup"))) if os.path.isdir("/home/box/bin") and os.access(str(HERE), os.W_OK) else pathlib.Path("reslope-redirect-backups")

def stamp():
    return datetime.datetime.now(datetime.timezone.utc).strftime("%Y%m%d-%H%M%S")

def remote(code, payload=None):
    """Run Python on reslope-origin through the existing SSH route."""
    data = base64.b64encode(json.dumps(payload or {}).encode()).decode()
    program = "import json, base64\nP = json.loads(base64.b64decode(" + repr(data) + "))\n" + code
    encoded = base64.b64encode(program.encode()).decode()
    cmd = "echo " + encoded + " | base64 -d | timeout 90 python3"
    inner = "ssh -T -o BatchMode=yes -o StrictHostKeyChecking=yes -o ConnectTimeout=8 root@" + IP + " " + shlex.quote(cmd)
    outer = "timeout 100 su - t3code -c " + shlex.quote(inner) + " </dev/null"
    key = os.path.expanduser("~/.ssh/fin_reslope_origin")
    if os.path.exists("/root/.ssh") and os.uname().nodename == "reslope-origin":
        args = [sys.executable, "-c", program]
        r = subprocess.run(args, text=True, capture_output=True, timeout=120)
    elif os.path.exists(key):
        args = ["ssh","-i",key,"-o","IdentitiesOnly=yes","-o","BatchMode=yes",
                "-o","StrictHostKeyChecking=yes","-o","ConnectTimeout=8",
                "root@"+IP,"timeout 100 python3 -"]
        r = subprocess.run(args, input=program, text=True, capture_output=True, timeout=120)
    else:
        args = ["/home/box/bin/vps_ssh.py", outer]
        r = subprocess.run(args, text=True, capture_output=True, timeout=120)
    if r.returncode:
        raise RuntimeError("Remote command failed: " + (r.stderr or r.stdout)[-2000:])
    lines = [l for l in r.stdout.splitlines() if l.startswith("RESULT=")]
    if not lines:
        raise RuntimeError("Remote command returned no result")
    return json.loads(lines[-1][7:])

def api(provider, method, path, body=None):
    headers = {"Accept": "application/json", "User-Agent": "reslope-redirects/1"}
    if provider == "spaceship":
        base = "https://spaceship.dev/api/v1"
        headers.update({"X-API-Key": os.environ["SPACESHIP_API_KEY"], "X-API-Secret": os.environ["SPACESHIP_API_SECRET"]})
    else:
        base = "https://developers.hostinger.com/api"
        headers["Authorization"] = "Bearer " + os.environ["HOSTINGER_API_TOKEN"]
    data = None
    if body is not None:
        data = json.dumps(body).encode()
        headers["Content-Type"] = "application/json"
    req = urllib.request.Request(base + path, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            raw = r.read()
            return json.loads(raw) if raw.strip() else None
    except urllib.error.HTTPError as e:
        detail = e.read().decode(errors="replace")[:1000]
        for k in ("SPACESHIP_API_KEY", "SPACESHIP_API_SECRET", "HOSTINGER_API_TOKEN", "DIGITALOCEAN_TOKEN"):
            if os.environ.get(k):
                detail = detail.replace(os.environ[k], "[REDACTED]")
        raise RuntimeError(f"{provider} {method} {path}: HTTP {e.code} {detail}") from None

def spaceship():
    items, skip = [], 0
    while True:
        d = api("spaceship", "GET", f"/dns/records/reslope.space?take=500&skip={skip}")
        page = d["items"]
        items.extend(page)
        skip += len(page)
        if skip >= d.get("total", len(items)) or not page:
            break
    if skip < d.get("total", len(items)):
        raise RuntimeError("Incomplete Spaceship DNS listing")
    return {"items": items, "total": len(items)}

def hostinger():
    return api("hostinger", "GET", "/dns/v1/zones/rslp.io")

def save(name, data):
    BACKUP.mkdir(parents=True, exist_ok=True)
    p = BACKUP / name
    p.write_text(data if isinstance(data, str) else json.dumps(data, indent=2) + "\n")
    print("Saved", p)
    return p

def web(url, resolve=None):
    args = ["curl", "-sS", "-I", "--max-time", "15", url]
    if resolve:
        args[1:1] = ["--resolve", resolve]
    r = subprocess.run(args, text=True, capture_output=True)
    status, location = 0, ""
    for line in r.stdout.splitlines():
        if line.startswith("HTTP/"):
            try:
                status = int(line.split()[1])
            except (IndexError, ValueError):
                pass
        elif line.lower().startswith("location:"):
            location = line.split(":", 1)[1].strip()
    return status, location, r.stdout + r.stderr

def check_origin():
    status, _, out = web("https://origin.reslope.space/")
    if status != 200:
        raise RuntimeError(f"origin.reslope.space returned {status}: {out}")
    print("https://origin.reslope.space/ -> 200")

READ_CADDY = r'''
from pathlib import Path
import subprocess
host = Path("/opt/reslope/deploy/Caddyfile").read_text()
live = subprocess.check_output(["docker","exec","reslope-caddy","cat","/etc/caddy/Caddyfile"], text=True)
print("RESULT=" + json.dumps({"host":host,"live":live}))
'''

WRITE_CADDY = r'''
from pathlib import Path
import subprocess, os

p = Path("/opt/reslope/deploy/Caddyfile")
if p.read_text() != P["expected"]:
    raise SystemExit("Caddyfile changed concurrently; refusing to write")

def run(*args, input=None):
    r = subprocess.run(args, input=input, text=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    if r.returncode:
        raise RuntimeError(" ".join(args) + " failed: " + (r.stderr or r.stdout)[-1500:])
    return r.stdout

tmp = "/tmp/reslope-redirects.Caddyfile"
try:
    run("docker","exec","-i","reslope-caddy","sh","-c","cat > " + tmp, input=P["new"])
    run("docker","exec","reslope-caddy","caddy","validate","--config",tmp,"--adapter","caddyfile")
finally:
    subprocess.run(["docker","exec","reslope-caddy","rm","-f",tmp], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

# Keep the inode: /etc/caddy/Caddyfile is a single-file bind mount.
with open(p, "r+") as f:
    f.write(P["new"])
    f.truncate()
    f.flush()
    os.fsync(f.fileno())
if run("docker","exec","reslope-caddy","cat","/etc/caddy/Caddyfile") != P["new"]:
    raise RuntimeError("Container does not see the updated Caddyfile")
run("docker","exec","reslope-caddy","caddy","validate","--config","/etc/caddy/Caddyfile","--adapter","caddyfile")
run("docker","exec","reslope-caddy","caddy","reload","--config","/etc/caddy/Caddyfile","--adapter","caddyfile")
print("RESULT=" + json.dumps({"ok":True}))
'''

def desired_caddy(current):
    # Preserve any unrelated existing blocks and append only missing redirect blocks.
    out = current
    for block in REDIRECT.strip().split("\n\n"):
        block = block.strip() + "\n"
        if block in out:
            continue
        for host in ("reslope.space", "www.reslope.space", "rslp.io", "www.rslp.io"):
            if host in block.splitlines()[0].replace(",", " ").replace("http://", " ").split():
                for line in out.splitlines():
                    if line and not line[0].isspace() and line.rstrip().endswith("{"):
                        names = [x.strip().replace("http://", "").replace("https://", "") for x in line.rstrip()[:-1].split(",")]
                        if host in names:
                            raise RuntimeError(f"Unexpected existing Caddy block for {host}; not changing it")
        out = out.rstrip() + "\n\n" + block
    return out

def without_redirects(current):
    out = current
    for block in REDIRECT.strip().split("\n\n"):
        out = out.replace("\n" + block.strip() + "\n", "")
    return out.rstrip() + "\n"

def plan_spaceship(d):
    items = d["items"]
    add = []
    for name in ("@", "www"):
        related = [x for x in items if x.get("name") == name and x.get("type") in ("A","AAAA","CNAME","ALIAS")]
        if not related:
            add.append({"type":"A","name":name,"address":IP,"ttl":300})
        elif len(related) == 1 and related[0]["type"] == "A" and related[0].get("address") == IP:
            continue
        else:
            raise RuntimeError(f"Conflicting reslope.space DNS records for {name}: {json.dumps(related)}")
    return add

def hrecords(zone):
    out = []
    for group in zone:
        for rec in group.get("records", []):
            out.append({"name":group["name"],"type":group["type"],"ttl":group.get("ttl"),
                        "content":rec["content"],"disabled":rec.get("is_disabled",False)})
    return out

def plan_hostinger(zone):
    rs = hrecords(zone)
    steps = []
    for name in ("@", "www"):
        rel = [r for r in rs if r["name"] in (name, "rslp.io" if name == "@" else "www.rslp.io")
               and r["type"] in ("A","AAAA","CNAME","ALIAS")]
        if len(rel) == 1 and rel[0]["type"] == "A" and rel[0]["content"] == IP and not rel[0]["disabled"]:
            continue
        if name == "@":
            if len(rel) != 1 or rel[0]["type"] != "A" or rel[0]["content"] != "2.57.91.91" or rel[0]["disabled"]:
                raise RuntimeError("Unexpected rslp.io apex DNS: " + json.dumps(rel))
            steps.append(("PATCH","/dns/v1/zones/rslp.io/records",
                          {"name":"@","type":"A","content":"2.57.91.91","new_content":IP,"ttl":300}))
        else:
            if len(rel) == 1 and rel[0]["type"] == "CNAME" and rel[0]["content"].rstrip(".") == "rslp.io" and not rel[0]["disabled"]:
                steps.append(("DELETE","/dns/v1/zones/rslp.io",
                              {"filters":[{"name":"www","type":"CNAME","content":rel[0]["content"]}]}))
            elif rel:
                raise RuntimeError("Unexpected www.rslp.io DNS: " + json.dumps(rel))
            steps.append(("POST","/dns/v1/zones/rslp.io/records",
                          {"name":"www","type":"A","content":IP,"ttl":300}))
    return steps

def clean_spaceship(records):
    return [{k:v for k,v in r.items() if k != "group"} for r in records]

def same(a,b):
    return sorted(json.dumps(x,sort_keys=True) for x in a) == sorted(json.dumps(x,sort_keys=True) for x in b)

def undo_spaceship(added):
    # Delete only records this run intended to add, and only if they exist.
    current = spaceship()["items"]
    remove = [a for a in added if any(c.get("type")=="A" and c.get("name")==a["name"] and c.get("address")==a["address"] for c in current)]
    if remove:
        for a in remove:
            a.pop("ttl",None)
        api("spaceship","DELETE","/dns/records/reslope.space",remove)

def restore_hostinger(before):
    orig = hrecords(before)
    current = hrecords(hostinger())
    def has(rs,name,typ,content):
        return any(r["name"]==name and r["type"]==typ and r["content"].rstrip(".")==content.rstrip(".") for r in rs)
    for name in ("@","www"):
        old = [r for r in orig if r["name"]==name and r["type"] in ("A","CNAME","AAAA","ALIAS")]
        now = [r for r in current if r["name"]==name and r["type"] in ("A","CNAME","AAAA","ALIAS")]
        if same(old,now):
            continue
        unexpected = [r for r in now if not (r["type"]=="A" and r["content"]==IP) and r not in old]
        if unexpected:
            raise RuntimeError("Cannot safely restore unexpected rslp.io records: " + json.dumps(unexpected))
        if name=="@" and len(old)==1 and old[0]["type"]=="A":
            if has(now,"@","A",IP):
                api("hostinger","PATCH","/dns/v1/zones/rslp.io/records",
                    {"name":"@","type":"A","content":IP,"new_content":old[0]["content"],"ttl":old[0]["ttl"]})
            elif not now:
                api("hostinger","POST","/dns/v1/zones/rslp.io/records",
                    {"name":"@","type":"A","content":old[0]["content"],"ttl":old[0]["ttl"]})
        elif name=="www":
            if has(now,"www","A",IP):
                api("hostinger","DELETE","/dns/v1/zones/rslp.io",
                    {"filters":[{"name":"www","type":"A","content":IP}]})
            for r in old:
                if not has(hrecords(hostinger()),name,r["type"],r["content"]):
                    api("hostinger","POST","/dns/v1/zones/rslp.io/records",
                        {"name":name,"type":r["type"],"content":r["content"],"ttl":r["ttl"]})

def apply(args):
    for k in ("SPACESHIP_API_KEY","SPACESHIP_API_SECRET"):
        if not os.environ.get(k):
            raise SystemExit(f"Missing {k}")
    have_h = bool(os.environ.get("HOSTINGER_API_TOKEN"))
    c = remote(READ_CADDY)
    if c["host"] != c["live"]:
        raise SystemExit("Host Caddyfile differs from the container's Caddyfile; stopping")
    new = desired_caddy(c["host"])
    sd = spaceship()
    sadd = plan_spaceship(sd)
    hd = hostinger() if have_h else None
    hsteps = plan_hostinger(hd) if have_h else []

    diff = "".join(difflib.unified_diff(c["host"].splitlines(True),new.splitlines(True),fromfile=CADDY,tofile=CADDY))
    print(diff or "Caddyfile already up to date")
    print("Spaceship add:",json.dumps(sadd))
    print("Hostinger changes:",json.dumps(hsteps) if have_h else "pending: HOSTINGER_API_TOKEN is not set")
    if not args.apply:
        print("Dry run only; pass --apply to make changes.")
        return

    ts=stamp()
    check_origin()
    if diff:
        save(f"Caddyfile.run-{ts}",c["host"])
    if sadd:
        save(f"reslope.space.dns.run-{ts}.json",sd)
    if hsteps:
        save(f"rslp.io.dns.run-{ts}.json",hd)

    changed_caddy=False
    changed_s=False
    changed_h=False
    try:
        if diff and not args.dns_only:
            changed_caddy=True
            remote(WRITE_CADDY,{"expected":c["host"],"new":new})
            print("Caddy validated and gracefully reloaded")
        check_origin()
        for pair in BLOCKS:
            for host in pair:
                status,loc,out=web(f"http://{host}/",resolve=f"{host}:80:{IP}")
                if status!=302 or loc!="https://reslope.dev/":
                    raise RuntimeError(f"Pre-DNS check failed for {host}: {status} {loc}")
        if args.caddy_only:
            return
        if sadd:
            changed_s=True
            api("spaceship","PUT","/dns/records/reslope.space",{"force":False,"items":sadd})
            after=spaceship()["items"]
            remaining=[x for x in after if not any(x.get("type")=="A" and x.get("name")==a["name"] and x.get("address")==IP for a in sadd)]
            if plan_spaceship({"items":after}) or not same(remaining,sd["items"]):
                raise RuntimeError("Spaceship DNS verification failed")
            print("Spaceship DNS updated and verified")
        if hsteps:
            changed_h=True
            for method,path,body in hsteps:
                api("hostinger",method,path,body)
            after=hostinger()
            def untouched(z):
                return [r for r in hrecords(z) if not (r["name"] in ("@","www") and r["type"] in ("A","CNAME"))]
            if plan_hostinger(after) or not same(untouched(hd),untouched(after)):
                raise RuntimeError("Hostinger DNS verification failed")
            print("Hostinger DNS updated and verified")
        if not have_h:
            print("Pending: rslp.io DNS; rerun with HOSTINGER_API_TOKEN to finish.")
    except BaseException as e:
        print("Failure:",e,file=sys.stderr)
        errors=[]
        if changed_h:
            try: restore_hostinger(hd); print("Restored rslp.io DNS")
            except Exception as x: errors.append("rslp.io: "+str(x))
        if changed_s:
            try: undo_spaceship([dict(x) for x in sadd]); print("Restored reslope.space DNS")
            except Exception as x: errors.append("reslope.space: "+str(x))
        if changed_caddy:
            try:
                now=remote(READ_CADDY)["host"]
                if now not in (c["host"],new):
                    raise RuntimeError("Caddyfile changed concurrently")
                remote(WRITE_CADDY,{"expected":now,"new":c["host"]})
                print("Restored Caddyfile and reloaded")
            except Exception as x: errors.append("Caddy: "+str(x))
        for x in errors:
            print("ROLLBACK ERROR:",x,file=sys.stderr)
        raise

def rollback(args):
    backups=sorted(BACKUP.glob("rslp.io.dns.run-*.json"))
    c=remote(READ_CADDY)
    old=without_redirects(c["host"])
    print("Rollback: remove the two redirect blocks and restore DNS for the four hostnames.")
    if not args.apply:
        print("".join(difflib.unified_diff(c["host"].splitlines(True),old.splitlines(True),fromfile=CADDY,tofile=CADDY)))
        print("Dry run only; pass --apply to roll back.")
        return

    # Restore DNS first so removed hosts do not point at a server without redirects.
    public_rslp=subprocess.run(["dig","+short","rslp.io","A","@aurora.dns-parking.com"],text=True,capture_output=True).stdout.split()
    if os.environ.get("HOSTINGER_API_TOKEN"):
        if backups:
            restore_hostinger(json.loads(backups[0].read_text()))
        else:
            current=hrecords(hostinger())
            if any(r["name"] in ("@","www") and r["type"]=="A" and r["content"]==IP for r in current):
                raise SystemExit("Missing original rslp.io DNS backup; stopping rollback")
    elif IP in public_rslp or backups:
        raise SystemExit("HOSTINGER_API_TOKEN is required to roll back rslp.io DNS")

    undo_spaceship([{"type":"A","name":n,"address":IP} for n in ("@","www")])
    if old != c["host"]:
        remote(WRITE_CADDY,{"expected":c["host"],"new":old})
    check_origin()
    print("Rollback complete")

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("action",choices=["apply","rollback"],default="apply",nargs="?")
    p.add_argument("--apply",action="store_true",help="make changes; otherwise dry run")
    g=p.add_mutually_exclusive_group()
    g.add_argument("--caddy-only",action="store_true")
    g.add_argument("--dns-only",action="store_true")
    args=p.parse_args()
    if args.dns_only:
        c=remote(READ_CADDY)
        if c["host"]!=c["live"] or desired_caddy(c["host"])!=c["host"]:
            raise SystemExit("Caddy redirects are not configured")
    (rollback if args.action=="rollback" else apply)(args)

if __name__=="__main__":
    main()
