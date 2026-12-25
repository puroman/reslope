/** What is unread for an account, as the list behind its bell has it. With `more`, the server has further ones. */
export interface Unread { count: number; more: boolean }
/** Null if the server cannot say it. */
export type Answer = Unread | { retryAfter: number } | null;

const minute = 60_000;

interface Options {
  /** The accounts that are signed in. No other one is asked about. */
  accounts(): Promise<{ id: string; baseUrl: string }[]>;
  /** Fails if the server does not answer. */
  ask(id: string, baseUrl: string): Promise<Answer>;
  changed(): void;
  now?(): number;
}

/** Asks the servers now and then what is unread for each account: one question at a time for each server, and less often while it does not answer. */
export function createUnread({ accounts, ask, changed, now = Date.now }: Options) {
  const known = new Map<string, Unread>();
  const servers = new Map<string, { asking: boolean; again: boolean; asked: number; until: number; failures: number }>();
  let asleep = false;

  function keep(id: string, next: Unread | null) {
    const before = known.get(id);
    if (next) known.set(id, next);
    else known.delete(id);
    if (before?.count !== next?.count || before?.more !== next?.more) changed();
  }

  async function visit(baseUrl: string, ids: string[], fresh: boolean) {
    const server = servers.get(baseUrl) ?? { asking: false, again: false, asked: -Infinity, until: 0, failures: 0 };
    servers.set(baseUrl, server);
    // An answer that is on its way can be older than what the person has just read.
    if (server.asking) return void (server.again ||= fresh);
    if (now() < server.until || !fresh && now() < server.asked + minute / 6) return;
    server.asking = true;
    server.again = false;
    for (const id of ids) {
      if (asleep) break;
      const answer = await ask(id, baseUrl).catch(() => ({ retryAfter: 60 * Math.min(2 ** server.failures++, 30) }));
      if (answer && "retryAfter" in answer) {
        server.until = now() + answer.retryAfter * 1000;
        break;
      }
      server.failures = 0;
      keep(id, answer);
    }
    server.asked = now();
    server.asking = false;
    if (server.again) await look(true);
  }

  /** Without `fresh`, a server that was asked a moment ago is left alone. */
  async function look(fresh = false) {
    if (asleep) return;
    const list = await accounts().catch(() => []);
    for (const id of known.keys()) if (!list.some(account => account.id === id)) known.delete(id);
    await Promise.all([...Map.groupBy(list, ({ baseUrl }) => baseUrl)].map(([baseUrl, group]) => visit(baseUrl, group.map(({ id }) => id), fresh)));
  }

  return {
    of: (id: string) => known.get(id),
    look,
    /** Asks every few minutes, not always after the same time, so that many apps do not ask together. */
    start(every = 5 * minute) {
      setTimeout(() => {
        void look();
        this.start(every);
      }, every * (0.8 + Math.random() * 0.4));
    },
    /** Nothing is asked while the computer sleeps. */
    sleep(on: boolean) {
      asleep = on;
      void look();
    },
  };
}
