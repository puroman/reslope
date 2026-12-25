import { afterEach, describe, expect, it, vi } from "vitest";
import { config, dataLimits } from "@/lib/config";
import { closeDbForTests } from "@/lib/db";
import { getSite } from "@/lib/db-sites";
import { backendsInUse, describeRuntime } from "@/lib/runtime";

afterEach(async () => {
  vi.unstubAllEnvs();
  await closeDbForTests();
});

describe.each([
  ["RESLOPE_DATA_MAX_BYTES", "maxBytes", 25 * 1024 * 1024],
  ["RESLOPE_DATA_MAX_DOCS", "maxDocs", 25_000],
  ["RESLOPE_DATA_KEEP_GENERATIONS", "keepGenerations", 20],
  ["RESLOPE_DATA_CACHE_BYTES", "cacheBytes", 256 * 1024 * 1024],
] as const)("%s", (name, key, fallback) => {
  it.each([undefined, "", "25MiB", "1_000", "1e3", "1.5", "-1", "0", "9007199254740992"])(
    "uses the default for %j", value => {
      vi.stubEnv(name, value);
      expect(dataLimits[key]).toBe(fallback);
    });

  it.each([[" 128 ", 128], ["9007199254740991", Number.MAX_SAFE_INTEGER]] as const)(
    "accepts %s", (input, expected) => {
      vi.stubEnv(name, input);
      expect(dataLimits[key]).toBe(expected);
    });
});

it.each([[undefined, 250], ["0", 0], ["800", 800]] as const)("sets the slow log threshold for %j", (value, ms) => {
  vi.stubEnv("RESLOPE_PERF_LOG_MS", value);
  expect(config.perfLogMs).toBe(ms);
});

it("uses the test runner's SQLite and local disk even with a bucket", () => {
  expect(process.env.VITEST).toBeTruthy();
  expect(process.env.RESLOPE_DB_DRIVER).toBe("sqlite");
  expect(config.dbDriver).toBe("sqlite");
  vi.stubEnv("RESLOPE_S3_BUCKET", "some-bucket");
  expect(config.storageDriver).toBe("local");
});

it("allows the integration suite to select Postgres", () => {
  vi.stubEnv("RESLOPE_DB_DRIVER", "postgres");
  expect(config.dbDriver).toBe("postgres");
});

const database = "postgres://u:p@db:5432/x";
function production(env: Record<string, string>) {
  for (const key of [
    "VITEST", "RESLOPE_DB_DRIVER", "RESLOPE_DATABASE_URL", "RESLOPE_STORAGE_DRIVER",
    "RESLOPE_S3_REGION", "RESLOPE_S3_BUCKET", "RESLOPE_S3_ENDPOINT", "RESLOPE_S3_ACCESS_KEY_ID",
    "RESLOPE_S3_SECRET_ACCESS_KEY", "RESLOPE_PUBLIC_URL", "RESLOPE_CREATE_POLICY", "RESLOPE_OIDC_ISSUER",
    "RESLOPE_OIDC_CLIENT_ID", "RESLOPE_OIDC_CLIENT_SECRET", "RESLOPE_PUBLISH_API_TOKEN",
    "RESLOPE_GOTENBERG_URL", "RESLOPE_OAUTH_CLIENT_HOSTS",
  ]) vi.stubEnv(key, undefined);
  for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
}

describe("production drivers", () => {
  it("defaults to Postgres and local disk and requires a database URL", () => {
    production({});
    expect(config.dbDriver).toBe("postgres");
    expect(config.sqliteAllowed).toBe(false);
    expect(config.storageDriver).toBe("local");
    expect(describeRuntime().errors.join("\n")).toMatch(/RESLOPE_DATABASE_URL is empty/);
  });

  it("accepts a configured database", () => {
    production({ RESLOPE_DATABASE_URL: database });
    expect(describeRuntime().errors).toEqual([]);
  });

  it("refuses SQLite at startup", () => {
    production({ RESLOPE_DB_DRIVER: "sqlite" });
    expect(describeRuntime().errors.join("\n")).toMatch(/test runner only/);
  });

  it("refuses SQLite at the store boundary", async () => {
    await closeDbForTests();
    production({ RESLOPE_DB_DRIVER: "sqlite" });
    await expect(getSite("nope")).rejects.toThrow(/test runner only/);
  });

  it("selects S3 for a bucket unless local disk is explicit", () => {
    production({ RESLOPE_S3_BUCKET: "some-bucket" });
    expect(config.storageDriver).toBe("s3");
    vi.stubEnv("RESLOPE_STORAGE_DRIVER", "local");
    expect(config.storageDriver).toBe("local");
    expect(describeRuntime().warnings.join("\n")).toMatch(/files will not go to the bucket/);
  });

  it("lists the missing bucket settings at startup", () => {
    production({ RESLOPE_DATABASE_URL: database, RESLOPE_S3_BUCKET: "b" });
    const errors = describeRuntime().errors.join("\n");
    expect(errors).toContain("RESLOPE_S3_ENDPOINT");
    expect(errors).toContain("RESLOPE_S3_ACCESS_KEY_ID");
    expect(errors).toContain("RESLOPE_S3_SECRET_ACCESS_KEY");
  });

  it("names the configured bucket", () => {
    production({
      RESLOPE_DATABASE_URL: database, RESLOPE_S3_BUCKET: "b", RESLOPE_S3_ENDPOINT: "https://cos.example",
      RESLOPE_S3_ACCESS_KEY_ID: "k", RESLOPE_S3_SECRET_ACCESS_KEY: "s",
    });
    const report = describeRuntime();
    expect(report.errors).toEqual([]);
    expect(report.lines.join("\n")).toContain("files: s3 bucket b");
  });
});

describe("startup diagnostics", () => {
  it("requires an identity provider for login-only publishing", () => {
    production({ RESLOPE_DATABASE_URL: database, RESLOPE_CREATE_POLICY: "login" });
    expect(describeRuntime().errors.join("\n")).toMatch(/all three OIDC settings/);
  });

  it("warns when publishing is open on a public address", () => {
    production({ RESLOPE_DATABASE_URL: database, RESLOPE_PUBLIC_URL: "https://hub.example.com" });
    const report = describeRuntime();
    expect(report.errors).toEqual([]);
    expect(report.warnings.join("\n")).toMatch(/anyone who can reach the service can upload/);
  });

  /** With a folder of its own: the one of a test run has the number of its process, which can contain what must not show. */
  function reportForDatabase(url: string) {
    production({ RESLOPE_DATABASE_URL: url, RESLOPE_DATA_DIR: "/srv/files" });
    return describeRuntime();
  }

  it.each(["db.test", "reader@db.test:5432", "[::1]:5432"])("allows @ in a passwordless query on %s without reporting the address", host => {
    const report = reportForDatabase(`postgres://${host}/db?application_name=ops@night`);
    expect(report.errors).toEqual([]);
    expect(report.lines[0]).toBe("database: postgres");
    expect(backendsInUse()[0]).toBe("database: postgres");
  });

  it.each(["7819/hiddenpart", "7819?hiddenpart", "7819#hiddenpart", "7819@hiddenpart", "7819@host/db?application_name=hiddenpart"])(
    "refuses misplaced password delimiters without printing either part (%s)", password => {
      const report = reportForDatabase(`postgres://me:${password}@db.test/reslope`);
      expect(report.errors.join(" ")).toMatch(/RESLOPE_DATABASE_URL.*percent-encode/);
      expect(JSON.stringify(report)).not.toMatch(/7819|hiddenpart|db\.test/);
      expect(backendsInUse()[0]).toBe("database: postgres");
    });

  it.each([
    ["postgres://me:12secret@db:5432/reslope?sslmode=disable", "postgres reslope at db:5432"],
    ["postgresql://me@db.test/reslope?password=12secret", "postgres reslope at db.test"],
    ["postgres://me:12secret@[::1]:5432/reslope", "postgres reslope at [::1]:5432"],
    ["postgres://12secret@db", "postgres at db"],
    ...[
      "postgres://me:12/secret@db/reslope", "postgres://me:12/secret@db/../reslope",
      "postgres://me:12#secret@db/reslope", "postgres://me:12?secret@db/reslope", "postgres://me:12@secret@db/reslope",
      "postgres://me@org:12/secret@db/reslope", "postgres://db/reslope?host=12secret", "12secret", "",
    ].map(url => [url, "postgres"]),
  ])("shows only the host and the name of the database in %j", (url, shown) => {
    const report = reportForDatabase(url);
    expect(backendsInUse()).toEqual(["database: " + shown, "files: local disk"]);
    expect(report.lines[0]).not.toMatch(/12|secret/);
  });

  it("ignores an unused region on local storage", () => {
    production({ RESLOPE_DATABASE_URL: "postgres://db.test/db", RESLOPE_STORAGE_DRIVER: "local", RESLOPE_S3_REGION: "local_test" });
    const report = describeRuntime();
    expect(report.errors).toEqual([]);
    expect(JSON.stringify(report)).not.toContain("local_test");
  });

  it.each(["us-east-1", "ap-nanjing", "auto", "nyc3"])("accepts a region named %s and a host list", region => {
    production({
      RESLOPE_DATABASE_URL: "postgresql://me:pass%40%2F%3F%23@db.test/db",
      RESLOPE_S3_BUCKET: "b", RESLOPE_S3_ENDPOINT: "https://s3.test", RESLOPE_S3_ACCESS_KEY_ID: "k", RESLOPE_S3_SECRET_ACCESS_KEY: "s",
      RESLOPE_S3_REGION: region, RESLOPE_OAUTH_CLIENT_HOSTS: "Client.test, another-2.example.test",
    });
    const report = describeRuntime();
    expect(report.errors).toEqual([]);
    expect(report.lines.join(" ")).toContain("client.test,another-2.example.test");
  });

  it.each([
    ["RESLOPE_OAUTH_CLIENT_HOSTS", "client.test,other.test:8080"],
    ["RESLOPE_OAUTH_CLIENT_HOSTS", "client.test,bad..test"],
    ["RESLOPE_OAUTH_CLIENT_HOSTS", "client.test.."],
    ["RESLOPE_OAUTH_CLIENT_HOSTS", "[::1]:443"],
    ["RESLOPE_S3_REGION", "region/path"],
    ["RESLOPE_S3_REGION", "-invalid"],
  ])("rejects %s = %j without logging the input", (key, value) => {
    production({ RESLOPE_DATABASE_URL: "postgres://db.test/db", RESLOPE_STORAGE_DRIVER: "s3", [key]: value });
    const report = describeRuntime();
    expect(report.errors.join(" ")).toContain(key);
    expect(JSON.stringify(report)).not.toContain(value);
  });

  it("omits paths, malformed bucket names and unknown drivers", () => {
    production({
      RESLOPE_DATABASE_URL: "postgres://db/path/to/secret", RESLOPE_S3_BUCKET: "https://secret@bucket",
      RESLOPE_S3_ENDPOINT: "https://s3.test/secret?token=secret",
    });
    expect(backendsInUse()).toEqual(["database: postgres at db", "files: s3 at s3.test"]);
    vi.stubEnv("RESLOPE_STORAGE_DRIVER", "secret");
    expect(backendsInUse()[1]).toBe("files: unknown");
    expect(describeRuntime().errors.join(" ")).toMatch(/RESLOPE_STORAGE_DRIVER/);
    expect(describeRuntime().errors.join(" ")).not.toContain("secret");
  });

  it("shows no credentials from the addresses of other services", () => {
    production({
      RESLOPE_DATABASE_URL: "postgres://me:secret@db/reslope", RESLOPE_GOTENBERG_URL: "http://me:secret@convert.test:3000",
      RESLOPE_OIDC_ISSUER: "https://me:secret@id.test", RESLOPE_OIDC_CLIENT_ID: "client", RESLOPE_OIDC_CLIENT_SECRET: "secret",
      RESLOPE_S3_BUCKET: "b", RESLOPE_S3_ENDPOINT: "https://secret-id:secret@s3.test/storage/v1", RESLOPE_S3_ACCESS_KEY_ID: "secret-id", RESLOPE_S3_SECRET_ACCESS_KEY: "secret",
    });
    expect(backendsInUse()[1]).toBe("files: s3 bucket b at s3.test");
    const lines = describeRuntime().lines.join("\n");
    expect(lines).toContain("gotenberg at convert.test:3000");
    expect(lines).not.toContain("secret");
  });

  it("reports card pictures apart from Office conversion", () => {
    const conversion = () => describeRuntime().lines.find(line => line.startsWith("document conversion:"));
    production({ RESLOPE_DATABASE_URL: database, RESLOPE_GOTENBERG_URL: "http://pictures.test:3000", RESLOPE_OFFICE_PREVIEWS: "off" });
    expect(describeRuntime().lines).toContain("card pictures: gotenberg at pictures.test:3000");
    expect(conversion()).toBe("document conversion: off (office uploads become download cards)");
    vi.stubEnv("RESLOPE_GOTENBERG_URL", undefined);
    expect(describeRuntime().lines).toContain("card pictures: off (cards load the live page)");
  });
});
