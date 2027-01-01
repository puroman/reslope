import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { packageManager } from "../../package.json";
import { image, chrome } from "./gallery-container.json";

const root = resolve(import.meta.dirname, "../..");
const pictures = "test/design-gallery/pictures";
// Keep host dependencies out of Linux and copy back only a complete set of pictures.
execFileSync("docker", [
  "run", "--rm", "--platform", "linux/amd64",
  "-v", root + ":/repo:ro", "-v", resolve(root, pictures) + ":/pictures",
  "-v", "reslope-design-cache:/cache", "-w", "/work",
  "-e", "TZ=UTC", "-e", "LANG=C.UTF-8", "-e", "LC_ALL=C.UTF-8",
  "-e", "GALLERY_IMAGE=" + image, "-e", "E2E_CHROME_NO_SANDBOX=1", "-e", "CHROME=" + chrome,
  "-e", "VERSION=" + packageManager.replace("bun@", ""),
  image, "bash", "-euo", "pipefail", "-c", `
    export PATH="/cache/bun-$VERSION:$PATH" BUN_INSTALL_CACHE_DIR=/cache/packages
    apt-get update -qq
    apt-get install -y --no-install-recommends unzip
    if ! command -v bun >/dev/null; then
      curl -fsSL "https://github.com/oven-sh/bun/releases/download/bun-v$VERSION/bun-linux-x64.zip" -o /tmp/bun.zip
      unzip -jo /tmp/bun.zip bun-linux-x64/bun -d "/cache/bun-$VERSION"
    fi
    tar -C /repo --exclude=.git --exclude='.env*' --exclude=node_modules --exclude=dist --exclude=test-results -cf - . | tar -xf -
    bun install --frozen-lockfile
    E2E_CHROME=$(bun node_modules/.bin/browsers install "$CHROME" --path /cache/chrome --format '{{path}}')
    export E2E_CHROME
    bun run update:gallery
    cp -R ${pictures}/. /pictures/
  `,
], { stdio: "inherit" });
