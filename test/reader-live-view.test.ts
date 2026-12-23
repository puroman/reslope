import { expect, it } from "vitest";
import { authorizationNotes, authorizationPage, hostQuestion, intervalLabel, runProblem, type LiveConnector } from "../apps/web/src/live-view";
import { translator } from "../apps/web/src/i18n";

const t = translator("en");
const connector = (declaration: unknown, more = {}) => ({ name: "feed", host: "status.example.com", declaration, ...more }) as LiveConnector;

it("opens only the exact authorization page of the chosen provider", () => {
  const google = "https://accounts.google.com/o/oauth2/v2/auth?state=1", linear = "https://linear.app/oauth/authorize?state=1";
  expect([authorizationPage(google, "google"), authorizationPage(linear, "linear")]).toEqual([google, linear]);
  for (const address of [linear, "http://accounts.google.com/o/oauth2/v2/auth", "https://accounts.google.com/other", "https://me@accounts.google.com/o/oauth2/v2/auth",
    "https://accounts.google.com.example/o/oauth2/v2/auth", `${google}#x`, "javascript:alert(1)", "", undefined, null]) expect(authorizationPage(address, "google"), String(address)).toBeNull();
});

it("asks again about a host when the version, the connector or the host changes", () => {
  const http = connector({ type: "http" });
  const asked = [hostQuestion(http, "a"), hostQuestion(http, "b"), hostQuestion({ ...http, name: "other" }, "a"), hostQuestion({ ...http, host: "other.example.com" }, "a")];
  expect(new Set(asked).size).toBe(4);
  expect(hostQuestion(connector({ type: "stripe" }), "a")).toBeUndefined();
});

it("says why nothing ran", () => {
  const stripe = connector({ type: "stripe" });
  const said = (status: number, retryAfter: string | null = null) => runProblem(status, retryAfter, stripe, false, t)?.text;
  expect([said(202), said(204)]).toEqual([undefined, undefined]);
  expect(said(429, "41.2")).toContain("in 42 s");
  for (const value of [null, "0", "soon"]) expect(said(429, value)).toBe("Runs start at most once a minute. Try again shortly.");
  expect(runProblem(404, null, stripe, true, t)?.text).toContain("The key is saved.");
});

it("reports each sign-in result once", () => {
  expect(authorizationNotes({ google: "changed", linear: "changed" })).toHaveLength(1);
  expect(authorizationNotes({ google: "connected", linear: "failed" }).map(note => note.tone)).toEqual(["success", "danger"]);
  expect(authorizationNotes({ google: "<b>", linear: null })).toEqual([]);
});

it("reads intervals aloud", () => {
  expect(["1m", "10m", "1h", "6h", "1d", "7d"].map(every => intervalLabel(every, t))).toEqual(["every minute", "every 10 minutes", "every hour", "every 6 hours", "every day", "every 7 days"]);
});
