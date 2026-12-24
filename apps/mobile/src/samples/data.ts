import type { Data } from "@/data";

/** The servers of the approved prototype. */
export const servers = { team: { host: "team.example.test" }, studio: { host: "studio.example.test" } };

/** Answers from memory. A state that needs another answer replaces that one method. */
export const sampleData: Data = {
  async addServer(address) {
    if (!Object.values(servers).some(({ host }) => host === address)) throw new Error("No sample server has this address");
  },
};
