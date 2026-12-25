/** What is unread for an account, as the list behind its bell has it. With `more`, the server has further ones. */
export interface Unread { count: number; more: boolean }
/** Null if there is none for this account. */
export type Answer = Unread | { retryAfter: number } | null;

const minute = 60_000;

interface Options {
  /** The accounts that are signed in. No other one is asked about. */
  accounts(): Promise<{ id: string; baseUrl: string }[]>;
  /** Fails only if the server does not answer, because then no other account there is asked. */
  ask(id: string, baseUrl: string): Promise<Answer>;
  changed(): void;
  now?(): number;
}

/** Asks the servers now and then what is unread for each account: one question at a time for each server, and less often while it does not answer. */
export function createUnread({ accounts, ask, changed, now = Date.now }: Options) {
  const known = new Map<string, Unread>();
  const servers = new Map<string, { asking: boolean; again: boolean; asked: number; busy: number; failures: number }>();
  let asleep = false;

  function keep(id: string, next: Unread | null) {
    const before = known.get(id);
    if (next) known.set(id, next);
    else known.delete(id);
    if (before?.count !== next?.count || before?.more !== next?.more) changed();
  }

  async function visit(baseUrl: string, ids: string[], fresh: boolean) {
    const server = servers.get(baseUrl) ?? { asking: false, again: false, asked: -Infinity, busy: 0, failures: 0 };
    servers.set(baseUrl, server);
    // An answer that is on its way can be older than what the person has just read.
    if (server.asking) return void (server.again ||= fresh);
    const { asked, busy, failures } = server, moment = minute / 6;
    const pause = fresh ? failures && moment : failures ? minute * Math.min(2 ** (failures - 1), 30) : moment;
    if (now() < Math.max(busy, asked + pause)) return;
    server.asking = true;
    server.again = false;
    for (const id of ids) {
      if (asleep) break;
      const answer = await ask(id, baseUrl).catch(() => "none" as const);
      server.failures = answer === "none" ? server.failures + 1 : 0;
      if (answer === "none") break;
      if (answer && "retryAfter" in answer) {
        server.busy = now() + answer.retryAfter * 1000;
        break;
      }
      keep(id, answer);
    }
    server.asked = now();
    server.asking = false;
    if (server.again) await look(true, baseUrl);
  }

  /**
   * With `fresh`, because the person looks or has just read something, it asks at once. A server that gave no answer then gets a moment, and one that is busy the time it wants.
   * With `only`, no other server is asked.
   */
  async function look(fresh = false, only?: string) {
    if (asleep) return;
    const list = await accounts().catch(() => []);
    for (const id of known.keys()) if (!list.some(account => account.id === id)) known.delete(id);
    await Promise.all([...Map.groupBy(list, ({ baseUrl }) => baseUrl)].filter(([baseUrl]) => !only || baseUrl === only).map(([baseUrl, group]) => visit(baseUrl, group.map(({ id }) => id), fresh)));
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
      void look(true);
    },
  };
}
