// Tells open readers that an artifact changed. With PostgreSQL the news reaches every server through NOTIFY.
import pg from "pg";
import { config } from "@/lib/config";
import { rbacQuery } from "@/lib/db";
import { createChannel, type Connect } from "@/lib/live/channel";

export interface SiteVersionEvent {
  siteId: string;
  versionId: string;
}
export interface SiteDataEvent {
  siteId: string;
  generation: number;
  updatedAt: number;
}
type SiteEvent = SiteVersionEvent | SiteDataEvent;

const CHANNEL = "reslope_events", RETRY_MS = 3_000;
const topicOf = (event: SiteEvent) => `${"versionId" in event ? "version" : "data"}:${event.siteId}`;
const onPostgres = () => config.dbDriver === "postgres";

const listen: Connect<SiteEvent> = async (receive, lost) => {
  const client = new pg.Client({ connectionString: config.databaseUrl });
  const close = () => client.end().catch(() => {});
  client.on("notification", ({ channel, payload }) => {
    if (channel !== CHANNEL || !payload) return;
    try {
      const event = JSON.parse(payload) as SiteEvent;
      receive(topicOf(event), event);
    } catch { /* not one of ours */ }
  });
  client.on("error", () => { void close(); lost(); });
  client.on("end", lost);
  try {
    await client.connect();
    await client.query(`LISTEN ${CHANNEL}`);
  } catch (error) {
    void close();
    throw error;
  }
  return { close };
};

const open = () => createChannel<SiteEvent>(() => onPostgres() ? listen : null, RETRY_MS);
let events = open();

function notify(event: SiteEvent): void {
  if (onPostgres()) void rbacQuery("SELECT pg_notify($1, $2)", [CHANNEL, JSON.stringify(event)]).catch(() => {});
  else events.deliver(topicOf(event), event);
}
export const notifySiteVersion = (siteId: string, versionId: string) => notify({ siteId, versionId });
export const notifySiteData = ({ siteId, generation, updatedAt }: SiteDataEvent) => notify({ siteId, generation, updatedAt });

/** The callback gets no event when some may have been missed. */
export const subscribeSiteVersion = (siteId: string, callback: (event?: SiteVersionEvent) => void) =>
  events.subscribe(`version:${siteId}`, event => callback(event as SiteVersionEvent | undefined));
export const subscribeSiteData = (siteId: string, callback: (event?: SiteDataEvent) => void) =>
  events.subscribe(`data:${siteId}`, event => callback(event as SiteDataEvent | undefined));

export const siteVersionListenerReady = () => events.ready();
export const closeSiteEvents = () => events.close();
export async function closeSiteEventsForTests(): Promise<void> {
  await closeSiteEvents();
  events = open();
}
