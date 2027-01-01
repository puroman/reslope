import { expect, it } from "vitest";
import { validateCapabilityDeclaration } from "@reslope/contracts/capabilities";
import { createDataPolicy } from "@/lib/data/policy";
import { starters } from "@/lib/template-library/starters";

it("keeps the club's journal personal even across updates and exposes just a reviewed summary", () => {
  const club = starters.find(item => item.id === "activity-club");
  expect(club).toBeDefined();
  const { declaration, warnings } = validateCapabilityDeclaration(club!.capabilities);
  expect(warnings).toEqual([]);
  expect(declaration.db).toMatchObject({
    sharing: [{ collection: "activities", target: "scores", fields: ["sport", "day", "minutes"] }],
    actions: { logWorkout: { operation: "create", path: "data/users/{self}/private/activities/{id}" } },
  });
  const journal = "data/users/A/private/activities/monday";
  for (const level of ["view", "interact", "owner"] as const) {
    for (const current of [declaration, { db: {} }]) {
      const peer = createDataPolicy({ current, served: declaration, viewer: { level, viewerId: "B" } });
      expect(peer.canRead(journal)).toBe(false);
      expect(peer.canWrite(journal)).toBe(false);
      expect(peer.canWrite("profile/A")).toBe(false);
      expect(peer.canRead("scores/A/activities/monday")).toBe(level !== "view");
      expect(peer.canCopy("profile/A")).toBe(false);
    }
  }
  const own = createDataPolicy({ current: declaration, served: declaration, viewer: { level: "interact", viewerId: "A" } });
  expect(own.canWrite(journal)).toBe(true);
  expect(own.canWrite("profile/A")).toBe(true);
  expect(own.canWrite("not-declared/one")).toBe(false);
});

it("preflights the app, the previous page during an update and the rollback path", async () => {
  const { preflight } = await import("../scripts/check-shared-app");
  const app = starters.find(item => item.id === "activity-club")!.capabilities!;
  expect(preflight(app, app)).toEqual([]);
  const widened = { ...app, db: { ...app.db, sharing: [{ collection: "activities", target: "scores", fields: ["minutes", "note"] }] } };
  expect(preflight(widened, app)).toContain("Review changed sharing fields for activities.");
  const open = { ...app, db: { ...app.db, rules: [] } };
  expect(preflight(open, app)).toContain("New app exposes scores to viewers.");
  expect(preflight({ ...app, db: { ...app.db, actions: {} } }, app)).toContain("Check clients using logWorkout before replacing it.");
});
