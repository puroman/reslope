import { describe, expect, it } from "vitest";
import { createDataPolicy } from "@/lib/data/policy";
import { mergeActivities, parseWorkouts, readWearables, wearablePath } from "../apps/web/src/wearables/model";

const viewer = "u_abcdefghijklmnopqrstuv";
const start = "2026-04-12T10:15:00.000Z";
const id = "wearable-" + Date.parse(start);
const apple = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE HealthData [<!ELEMENT HealthData ANY>]>
<HealthData locale="en_GB">
  <Me dateOfBirth="private"/>
  <Record type="HKQuantityTypeIdentifierHeartRate" value="145"/>
  <Workout workoutActivityType="HKWorkoutActivityTypeRunning" sourceName="Private Watch"
    startDate="2026-04-12 11:15:00 +0100" duration="23.2" durationUnit="min" totalDistance="4.5">
    <MetadataEntry key="route" value="private"/>
  </Workout>
</HealthData>`;
const csv = "sport,start,minutes\r\nrunning,2026-04-12T10:15:00Z,25\r\n";
const parse = (s: string, extension = "xml") => parseWorkouts(new File([s], "private." + extension));

describe("personal wearable imports", () => {
  it("only keeps workout summaries and converts explicit time zones", async () => {
    expect(await parse(apple)).toEqual([{ id, source: "apple-health", sport: "Run", start, minutes: 23 }]);
    expect((await parse(apple.replace('23.2" durationUnit="min', '120" durationUnit="s')))[0].minutes).toBe(2);
  });
  it("streams through unrelated records and keeps Apple strength sessions on the starter’s sport list", async () => {
    const file = apple.replace("<Workout ", '<Record type="Other" value="42"/>'.repeat(12_000) + "<Workout ")
      .replace("TypeRunning", "TypeTraditionalStrengthTraining");
    expect(await parse(file)).toEqual([{ id, source: "apple-health", sport: "Strength", start, minutes: 23 }]);
  });
  it("uses the same stable key for corrected workouts, manual exports and repeat imports", async () => {
    const before = await parse(apple);
    const update = await parse(csv + csv.split("\r\n")[1], "CSV");
    expect(update).toEqual([{ id, source: "csv", sport: "Run", start, minutes: 25 }]);
    const another = await parse(csv.replace("04-12", "04-13"), "csv");
    expect(mergeActivities([...another, ...before], update)).toEqual([...another, ...update]);
    expect(mergeActivities(update, update)).toEqual(update);
  });
  it("fails closed on unrelated data, invalid values, ambiguous dates and hostile XML", async () => {
    for (const input of ["", csv.replace("minutes", "notes"), csv.replace("25", "0"), csv.replace("25", "Infinity"),
      csv.replace("04-12", "02-30"), csv.replace("Z", ""), csv.replace("running", "=1+1")]) {
      await expect(parse(input, "csv")).rejects.toThrow();
    }
    for (const input of [apple.slice(0, -3), apple.replace("min", "kg"), apple.replace("23.2", "0x40"), apple.replace("<!ELEMENT HealthData ANY>", '<!ENTITY x SYSTEM "file:///tmp/test">'),
      "<HealthData/>", "<body/>"]) await expect(parse(input)).rejects.toThrow();
  });
  it("refuses to overwrite unrelated documents or trust private extra fields from the page", async () => {
    const activities = await parse(apple);
    expect(readWearables({ link: null, activities })).toEqual({ link: null, activities });
    expect(() => readWearables({ notes: "private" })).toThrow();
    expect(() => readWearables({ link: null, activities: [{ ...activities[0], secret: "token" }] })).toThrow();
    expect(() => readWearables({ link: null, activities: [{ ...activities[0], id: "other" }] })).toThrow();
  });
  it("scopes the document to the runtime identity, including against the app owner and copies", () => {
    const path = wearablePath(viewer);
    expect(path).toBe("data/users/" + viewer + "/wearables");
    expect(() => wearablePath("u_abcd/../other")).toThrow();
    const served = { db: {}, user: {} };
    const mine = createDataPolicy({ served, current: served, viewer: { viewerId: viewer, level: "interact" } });
    expect(mine.canRead(path) && mine.canWrite(path)).toBe(true);
    expect(mine.canCopy(path)).toBe(false);
    const owner = createDataPolicy({ served, current: served, viewer: { viewerId: "other", level: "owner" } });
    expect(owner.canRead(path) || owner.canWrite(path)).toBe(false);
  });
});
