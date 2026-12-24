import type { Data } from "@/data";

/** The servers of the approved prototype. */
export const servers = {
  team: { name: "Team", host: "team.example.test", person: "Alex Morgan", email: "alex@example.test", version: "0.5.0" },
  studio: { name: "Studio", host: "studio.example.test", person: "Alex Morgan", email: "alex@studio.test", version: "0.5.0" },
};

/** Answers from memory. A state that needs another answer replaces that one method. */
export const sampleData: Data = {
  async addServer(address) {
    if (!Object.values(servers).some(({ host }) => host === address)) throw new Error("No sample server has this address");
  },
};
