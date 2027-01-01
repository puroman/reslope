/** The reader only accepts this projection. Neither the file nor arbitrary device metadata belongs in app data. */
const kinds = { running: "Run", walking: "Walk", cycling: "Cycle", swimming: "Swim", hiking: "Hike",
  rowing: "Row", strength: "Strength", yoga: "Yoga", other: "Other" } as const;
const sports = Object.values(kinds);
const sportName = (kind: string) => Object.hasOwn(kinds, kind) ? kinds[kind as keyof typeof kinds] : undefined;
type Sport = typeof sports[number];
export type Activity = { id: string; source: "apple-health" | "csv"; sport: Sport; start: string; minutes: number };
export type Wearables = { link: string | null; activities: Activity[] };
export const capacity = 1200; // Fits the document limit even at the largest field sizes.

function invalid(): never { throw new Error("Invalid workout data."); }

export function wearablePath(id: string) {
  if (!/^u_[\w-]{22}$/.test(id)) invalid();
  return `data/users/${id}/wearables`;
}

function workout(source: Activity["source"], sport: string, timestamp: string, duration: number): Activity {
  const instant = Date.parse(timestamp);
  const minutes = Math.max(1, Math.round(duration));
  if (!sports.includes(sport as Sport) || !Number.isFinite(instant) || !Number.isFinite(duration) || duration <= 0 || minutes > 10080 ||
    !/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-]\d\d:\d\d)$/.test(timestamp) ||
    new Date(timestamp.slice(0, 10)).toISOString().slice(0, 10) !== timestamp.slice(0, 10)) invalid();
  return { id: "wearable-" + instant, source, sport: sport as Sport, start: new Date(instant).toISOString(), minutes };
}

function appleWorkout({ workoutActivityType, startDate, duration, durationUnit }: Record<string, string>) {
  if (!/^HKWorkoutActivityType[A-Za-z]+$/.test(workoutActivityType) || !/^\d+(?:\.\d+)?$/.test(duration)) invalid();
  const kind = workoutActivityType.slice("HKWorkoutActivityType".length).toLowerCase();
  const sport = sportName(kind) ?? (kind.endsWith("strengthtraining") ? "Strength" : "Other");
  const start = startDate.replace(/^(\S+) (\S+) ([+-]\d\d)(\d\d)$/, "$1T$2$3:$4");
  const factor = durationUnit === "min" ? 1 : durationUnit === "s" ? 1 / 60 : durationUnit === "hr" ? 60 : invalid();
  return workout("apple-health", sport, start, Number(duration) * factor);
}

async function parseApple(file: File, add: (item: Activity) => void, signal?: AbortSignal) {
  // The Health export has an inline DTD and potentially millions of non-workout records.
  // Stream it without a DOM or external entity resolver.
  const { SAXParser } = await import("sax");
  const parser = new SAXParser(true, { strictEntities: true, maxTagDepth: 64, maxBufferLength: 256 * 1024 });
  let depth = 0, lastTag = 0;
  parser.ondoctype = text => { if (/<!ENTITY|\b(?:SYSTEM|PUBLIC)\b/.test(text)) invalid(); };
  parser.onopentag = ({ name, attributes }) => {
    lastTag = parser.position;
    if (++depth === 1 && name !== "HealthData") invalid();
    if (depth === 2 && name === "Workout") add(appleWorkout(attributes));
  };
  parser.onclosetag = () => { depth--; };
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const chunk = 256 * 1024;
  for (let offset = 0; offset < file.size; offset += chunk) {
    signal?.throwIfAborted();
    parser.write(decoder.decode(await file.slice(offset, offset + chunk).arrayBuffer(), { stream: true }));
    if (parser.position - lastTag > 4 * chunk) invalid();
  }
  parser.write(decoder.decode()).close();
}

const recent = (a: Activity, b: Activity) => b.start.localeCompare(a.start);

export async function parseWorkouts(file: File, signal?: AbortSignal) {
  const items = new Map<string, Activity>();
  function add(item: Activity) {
    items.set(item.id, item);
    if (items.size > 50_000) invalid();
  }
  if (/\.xml$/i.test(file.name) && file.size <= 2 ** 31) {
    await parseApple(file, add, signal);
  } else if (/\.csv$/i.test(file.name) && file.size <= 4 * 1024 * 1024) {
    const [header, ...rows] = (await file.text()).trim().split(/\r?\n/);
    if (header !== "sport,start,minutes") invalid();
    for (const row of rows) {
      const [sport, start, minutes, extra] = row.split(",");
      if (extra !== undefined || !/^\d+(?:\.\d+)?$/.test(minutes)) invalid();
      add(workout("csv", sportName(sport) ?? sport, start, Number(minutes)));
    }
  } else invalid();
  if (!items.size) invalid();
  return [...items.values()].sort(recent);
}

export function mergeActivities(saved: Activity[], selected: Activity[]) {
  const unique = new Map([...saved, ...selected].map(item => [item.id, item]));
  return [...unique.values()].sort(recent);
}

/** An artifact also has write access to its user's documents. Don't echo unknown properties or interpret them as consent. */
export function readWearables(input: unknown): Wearables {
  if (!input || typeof input !== "object" || Object.keys(input).length !== 2 || !("activities" in input) || !("link" in input)) invalid();
  const { link, activities } = input;
  if (link !== null && (typeof link !== "string" || !/^[a-f0-9-]{36}$/.test(link))) invalid();
  if (!Array.isArray(activities) || activities.length > capacity) invalid();
  return { link, activities: activities.map(item => {
    if (!item || Object.keys(item).length !== 5 || !["apple-health", "csv"].includes(item.source)) invalid();
    const clean = workout(item.source, item.sport, item.start, item.minutes);
    if (item.id !== clean.id || item.start !== clean.start || item.minutes !== clean.minutes) invalid();
    return clean;
  }) };
}
