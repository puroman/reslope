"""Check local files or the exact dev commit being promoted."""
import json
import re
from pathlib import Path


def check_versions(read):
    version = read("package.json")["version"]
    if not re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+", version):
        raise SystemExit(f"::error::Invalid release version {version}")
    cli = read("cli/package.json")
    server = read("server.json")
    package, = server["packages"]
    for field, actual in [
        ("cli/package.json", cli["version"]),
        ("server.json", server["version"]),
        ("server.json packages[0]", package["version"]),
    ]:
        if actual != version:
            raise SystemExit(f"::error::{field} version {actual} differs from package.json {version}")
    if server["name"] != cli["mcpName"] or package["identifier"] != cli["name"]:
        raise SystemExit("::error::Registry and npm package names disagree")


if __name__ == "__main__":
    check_versions(lambda path: json.loads(Path(path).read_text()))
