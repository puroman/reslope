import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createConnections, memoryStores } from "@reslope/connections";
import { destination, isArtifact, isPress, readerSlug, isSignOut, mayInterfaceRequest, mayNavigate, mayOpenPage, mayRequest, mayUse, namesAccount, opensInBrowser, partition, readArtifact, serverOf, wantsSession } from "../src/rules.ts";

const hosted = "https://pages.example.test";
const local = "http://127.0.0.1:4310";
const at = (origin: string) => ({ origin, base: "" });

// Address, then whether it may be loaded and whether the system browser may open it as a link.
const outside: [address: string, request: boolean, browser: boolean][] = [
  ["https://cdn.example.org/font.woff2", true, true],
  ["https://cdn.example.org:8443/", true, true],
  ["https://cdn.example.org./", true, true],
  ["wss://live.example.org/", true, false],
  ["http://cdn.example.org/", false, true],
  ["ws://live.example.org/", false, false],
  ["https://pages.example.test.localhost/", false, false],
  ["http://127.0.0.1:11434/", false, false],
  ["https://127.0.0.1/", false, false],
  ["http://127.1/", false, false],
  ["https://0x7f.1/", false, false],
  ["https://2130706433/", false, false],
  ["https://0.0.0.0/", false, false],
  ["ws://127.0.0.1:9000/", false, false],
  ["wss://127.0.0.1:9000/", false, false],
  ["http://localhost:3000/", false, false],
  ["https://localhost/", false, false],
  ["https://localhost./", false, false],
  ["https://LOCALHOST/", false, false],
  ["https://app.localhost/", false, false],
  ["https://app.localhost./", false, false],
  ["http://[::1]:3000/", false, false],
  ["https://[::1]/", false, false],
  ["https://[::ffff:127.0.0.1]/", false, false],
  ["https://10.0.0.1/", false, false],
  ["https://172.16.0.1/", false, false],
  ["https://192.168.1.1/", false, false],
  ["https://169.254.169.254/", false, false],
  ["https://[fd00::1]/", false, false],
  ["https://8.8.8.8/", false, false],
  ["https://printer/", false, false],
  ["https://printer.local/", false, false],
  ["https://wiki.internal/", false, false],
  ["https://nas.home.arpa/", false, false],
  ["file:///etc/passwd", false, false],
  ["ftp://files.example.org/", false, false],
  ["mailto:someone@example.org", false, false],
  ["javascript:alert(1)", false, false],
  ["data:text/html,hello", true, false],
  ["blob:null/5f3c", true, false],
  ["about:srcdoc", true, false],
  ["not an address", false, false],
  ["", false, false],
];

describe("Addresses outside the server", () => {
  for (const [address, request, browser] of outside) {
    it(JSON.stringify(address), () => {
      for (const origin of [hosted, local]) {
        assert.equal(mayRequest(address, origin), request, "request from " + origin);
        assert.equal(destination(address, at(origin)), null, "window of " + origin);
        assert.equal(mayInterfaceRequest(address, at(origin)), /^(data|blob|about):/.test(address), "interface for " + origin);
        assert.equal(mayNavigate(address, at(origin), origin + "/api/preview/page/"), false, "preview of " + origin);
        assert.equal(mayNavigate(address, at(origin), ""), request, "embed in " + origin);
        assert.equal(opensInBrowser(address, origin), browser, "link from " + origin);
      }
    });
  }
  it("does not send a password in a link to the browser", () => {
    assert.equal(opensInBrowser("https://name:secret@example.org/", hosted), false);
  });
});

it("names the account in every request to /api/v1 but the documented few", () => {
  for (const base of ["", "/tools"]) {
    const server = { origin: hosted, base }, named = (method: string, path: string) => namesAccount(method, hosted + base + path, server);
    for (const call of ["POST /api/v1/uploads", "PUT /api/v1/uploads/one/files/a/handoff", "POST /api/v1/uploads/one/handoff", "GET /api/v1/feed?page=2", "POST /api/v1/auth/logout", "POST /api/v1/device/approve"]) {
      assert.equal(named(...call.split(" ") as [string, string]), true, call);
    }
    for (const call of ["GET /api/v1/instance", "GET /api/v1/explore?q=a", "GET /api/v1/auth/me", "POST /api/v1/auth/app-session", "POST /api/v1/device/start", "POST /api/v1/device/poll", "PUT /api/v1/uploads/one/handoff",
      "GET /api/preview/one/", "GET /oauth/token", "GET /api/v10/feed"]) assert.equal(named(...call.split(" ") as [string, string]), false, call);
    assert.equal(namesAccount("POST", "https://cdn.example.org" + base + "/api/v1/uploads", server), false);
    assert.equal(isSignOut("POST", hosted + base + "/api/v1/auth/logout", server), true);
    assert.equal(isSignOut("GET", hosted + base + "/api/v1/auth/logout", server), false);
  }
});

it("makes sure of the session for everything that the interface asks for a person", () => {
  const server = { origin: hosted, base: "/tools" }, wants = (call: string) => {
    const [method, path] = call.split(" ");
    return wantsSession(method, hosted + "/tools" + path, server);
  };
  for (const call of ["POST /api/v1/uploads", "DELETE /api/v1/artifacts/one", "GET /api/v1/auth/me", "GET /api/v1/feed?page=2"]) assert.equal(wants(call), true, call);
  for (const call of ["POST /api/v1/auth/logout", "POST /api/v1/auth/app-session", "GET /api/v1/instance", "GET /api/preview/one/"]) assert.equal(wants(call), false, call);
});

describe("The server itself", () => {
  const servers = {
    [hosted]: ["https://pages.example.test/s/page", "https://pages.example.test:443/", "wss://pages.example.test/live"],
    [local]: ["http://127.0.0.1:4310/s/page", "ws://127.0.0.1:4310/live"],
    "http://localhost:4310": ["http://localhost:4310/", "ws://localhost:4310/"],
    "http://[::1]:4310": ["http://[::1]:4310/", "ws://[::1]:4310/"],
    "https://pages.internal": ["https://pages.internal/", "wss://pages.internal/"],
  };
  for (const [origin, addresses] of Object.entries(servers)) {
    it("works at " + origin, () => {
      for (const address of addresses) {
        assert.equal(mayRequest(address, origin), true, address);
      }
    });
  }
  it("is one port and one scheme", () => {
    for (const address of ["http://127.0.0.1:4311/", "ws://127.0.0.1:4311/", "https://127.0.0.1:4310/", "http://localhost:4310/"]) {
      assert.equal(mayRequest(address, local), false, address);
      assert.equal(destination(address, at(local)), null, address);
      assert.equal(mayInterfaceRequest(address + "api/v1/instance", at(local)), false, address);
    }
    assert.equal(mayRequest("http://pages.example.test/", hosted), false);
    assert.equal(destination("https://pages.example.test:8443/", at(hosted)), null);
  });
  it("does not include other ports of its computer", () => {
    const other = ["https://pages.example.test:8443/", "wss://pages.example.test:8443/", "http://pages.example.test/", "ws://pages.example.test/",
      "http://pages.example.test:443/", "https://pages.example.test./", "https://pages.example.test.:8443/"];
    for (const address of other) {
      assert.equal(mayRequest(address, hosted), false, address);
      assert.equal(mayNavigate(address, at(hosted), ""), false, "embed of " + address);
    }
    for (const address of ["https://pages.example.test/", "wss://pages.example.test/"]) {
      assert.equal(mayRequest(address, "https://pages.example.test:8443"), false, address);
    }
    for (const address of ["https://pages.example.test:8443/", "wss://pages.example.test:8443/"]) {
      assert.equal(mayRequest(address, "https://pages.example.test:8443"), true, address);
    }
    assert.equal(mayRequest("https://files.pages.example.test/", hosted), true);
  });
  it("is never handed to the system browser", () => {
    for (const address of ["https://pages.example.test/s/page", "https://pages.example.test:8443/", "http://pages.example.test/", "https://pages.example.test./"]) {
      assert.equal(opensInBrowser(address, hosted), false, address);
    }
  });
  it("never shows a page's own blob in the window", () => {
    assert.equal(destination("blob:" + local + "/5f3c", at(local)), null);
  });
});

describe("The interface", () => {
  const tools = serverOf({ origin: hosted, baseUrl: hosted + "/tools" });
  it("knows where the server is mounted", () => {
    assert.deepEqual(tools, { origin: hosted, base: "/tools" });
    assert.deepEqual(serverOf({ origin: hosted, baseUrl: hosted }), at(hosted));
  });
  it("and a frame in it ask the server for its API only", () => {
    for (const [address, allowed] of [["/tools/api/v1/feed", true], ["/tools/api/preview/page/?x=/", true], ["/tools/api/../icon.png", false], ["/tools/api/%2e%2e/icon.png", false],
      ["/tools/", false], ["/tools/api", false], ["/tools/apis/x", false], ["/tools/icon.png", false], ["/favicon.ico", false], ["/api/v1/feed", false], ["/toolsapi/api/", false]] as const) {
      assert.equal(mayInterfaceRequest(hosted + address, tools), allowed, address);
      assert.equal(mayNavigate(hosted + address, tools, ""), allowed, address);
      assert.equal(mayNavigate(hosted + address, tools, hosted + "/tools/api/preview/page/"), allowed, address);
    }
    assert.equal(mayInterfaceRequest("https://cdn.example.org/font.woff2", tools), false);
  });
  it("opens its pages from the app, and nothing else of the server", () => {
    for (const [address, to] of [["/tools", "page"], ["/tools/", "page"], ["/tools/s/page?version=1#top", "page"], ["/tools/oauth/authorize?client_id=app&state=1", "browser"], ["/tools/activate?code=ABCD-EFGH", "browser"], ["/tools/activate", "browser"],
      ["/tools/oauth/authorizeX", "page"], ["/tools/oauth/authorize/x", "page"], ["/tools/oauth", "page"], ["/tools/activate%2F", "page"], ["/tools/activated", "page"], ["/oauth/authorize", null], ["/activate", null],
      ["/tools/for-agents", "browser"], ["/tools/for-agents/reference", "browser"], ["/tools/for-agents?lang=en", "browser"],
      ["/tools/for-agentsX", "page"], ["/tools/for-agents.md", "page"], ["/tools/for-agents/other", "page"], ["/tools/for-agents%2Freference", "page"],
      // The interface shows the same page for these.
      ["/tools/activate?code=ABCD-EFGH#x", "browser"], ["/tools/activate/?code=ABCD-EFGH", "browser"], ["/tools/activate//", "browser"], ["/tools/%61ctivate?code=ABCD-EFGH", "browser"], ["/tools/oauth/authorize?state=1#x", "browser"], ["/tools/for-agents/", "browser"], ["/tools/for-agents#x", "browser"],
      ["/tools/oauth%2Fauthorize", "page"], ["/tools/activate%", "page"], ["/tools/x/for-agents", "page"], ["/for-agents", null], ["/tools/for-agents/../api/v1/feed", null], ["/tools/for-agents/%2e%2e/api/v1/feed", null],
      ["/tools/api/auth/login?return_to=/", "sign-in"], ["/tools/api/auth/login?silent=1&return_to=/", null],
      ["/tools/api/auth/login?return_to=/&switch_account=1", "switch-account"], ["/tools/api/desktop/sign-out", "sign-out"], ["/api/desktop/sign-out", null], ["/tools/api/auth/login?silent=1&switch_account=1", null], ["/api/auth/login?switch_account=1", null], ["/tools/api/v1/feed?switch_account=1", null],
      ["/tools/api/desktop/move?artifact=plan-1_a", "move"], ["/api/desktop/move?artifact=plan", null], ["/tools/api/desktop/move", null], ["/tools/api/desktop/move?artifact=../x", null], ["/tools/api/desktop/other?artifact=plan", null],
      ["/tools/api/v1/instance", null], ["/tools/oauth/decision", null], ["/", null], ["/toolshed", null], ["/api/auth/login", null]] as const) {
      assert.equal(destination(hosted + address, tools), to, address);
      assert.equal(mayOpenPage(hosted + address, tools), to === "page", address);
    }
    for (const user of ["ada@", "ada:x@", ":x@"]) assert.equal(destination(hosted.replace("//", "//" + user) + "/tools/for-agents", tools), null, user);
  });
});

it("knows the page of an artifact or a collection of a server in the list", () => {
  const tools = serverOf({ origin: hosted, baseUrl: hosted + "/tools" });
  for (const [address, is] of [["/tools/s/page", true], ["/tools/s/page/", true], ["/tools/s/page?version=ver_1#comment=cm_1", true], ["/tools/c/set?folder=f1", true], ["/tools/v/token", true],
    ["/s/page", false], ["/toolshed/s/page", false], ["/tools/", false], ["/tools/me", false], ["/tools/account", false], ["/tools/s/", false], ["/tools/s/page/more", false], ["/tools/s/..%2Fapi", false],
    ["/tools/activate?code=ABCD-EFGH", false], ["/tools/api/auth/login", false], ["/tools/s/../api/v1/feed", false]] as const) assert.equal(isArtifact(hosted + address, tools), is, address);
  for (const [address, slug] of [["/tools/s/page", "page"], ["/tools/s/page/", "page"], ["/tools/s/page/part2.html", "page"], ["/tools/s/page/deep/part%202.html?version=2#top", "page"], ["/tools/v/page?version=2#top", ""], ["/tools/notifications/n_1?message=m_1", ""], ["/tools/notifications", null],
    ["/tools/v/page/part2.html", null], ["/tools/c/page", null], ["/tools/", null], ["/tools/s/", null], ["/tools/s//part2.html", null], ["/s/page", null]] as const) assert.equal(readerSlug(hosted + address, tools), slug, address);
  for (const address of ["https://other.example.org/tools/s/page", hosted.replace("//", "//ada@") + "/tools/s/page", "javascript:alert(1)", "/tools/s/page"]) assert.equal(isArtifact(address, tools), false, address);
});

it("counts one press of a mouse button or key once", () => {
  for (const input of [{ type: "mouseUp", button: "left" }, { type: "mouseUp", button: "middle" },
    { type: "keyDown", key: "Enter", isAutoRepeat: false }, { type: "keyDown", key: " ", isAutoRepeat: false }]) {
    assert.equal(isPress(input), true, JSON.stringify(input));
  }
  for (const input of [{ type: "mouseDown", button: "left" }, { type: "mouseUp", button: "right" }, { type: "mouseUp" }, { type: "mouseMove" },
    { type: "keyDown", key: "Enter", isAutoRepeat: true }, { type: "keyDown", key: " ", isAutoRepeat: true },
    { type: "keyUp", key: "Enter", isAutoRepeat: false }, { type: "keyDown", key: "a", isAutoRepeat: false }]) {
    assert.equal(isPress(input), false, JSON.stringify(input));
  }
});

it("gives only the server's own page a permission, and only to copy and to fill the screen", () => {
  for (const permission of ["clipboard-sanitized-write", "fullscreen"]) {
    assert.equal(mayUse(permission, { main: true, origin: local }, local), true, permission);
    // A frame, an uploaded page alone in the window, and another port.
    assert.equal(mayUse(permission, { main: false, origin: local }, local), false, permission);
    assert.equal(mayUse(permission, { main: true, origin: "null" }, local), false, permission);
    assert.equal(mayUse(permission, { main: true, origin: "http://127.0.0.1:4311" }, local), false, permission);
  }
  for (const permission of ["clipboard-read", "notifications", "geolocation", "media", "midi", "openExternal", "local-network-access", "unknown"]) {
    assert.equal(mayUse(permission, { main: true, origin: local }, local), false, permission);
  }
});

it("gives two connections to one server two sessions, named by their ids", async () => {
  const connections = createConnections(memoryStores());
  const first = await connections.add({ baseUrl: hosted, label: "../persist:shared" });
  const second = await connections.add({ baseUrl: hosted, label: "../persist:shared" });
  assert.notEqual(partition(first, true), partition(second, true));
  assert.equal(partition(first, true), "persist:connection-" + first.id);
  assert.equal(partition(first, false), "connection-" + first.id);
  assert.equal(partition(await connections.current() ?? second, true), partition(first, true));
});

it("knows which artifact the interface has read for its reader", () => {
  const server = { origin: "https://team.example.com", base: "/tools" }, at = "https://team.example.com/tools/api/v1/artifacts/";
  assert.equal(readArtifact("GET", at + "plan-1?view=metadata&controls=reader", server), "plan-1");
  for (const [method, address] of [["GET", at + "plan-1?view=metadata"], ["POST", at + "plan-1?controls=reader"], ["GET", at + "plan-1/versions?controls=reader"], ["GET", at + "..%2Fx?controls=reader"],
    ["GET", "https://other.example.com/tools/api/v1/artifacts/plan-1?controls=reader"], ["GET", "https://team.example.com/api/v1/artifacts/plan-1?controls=reader"]]) assert.equal(readArtifact(method, address, server), null, address);
});
