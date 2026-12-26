/** The agents that can be connected, with their own names. Each has one access, so that its command stays the same when it is connected again. */
export const agents = { claude: "Claude Code", codex: "Codex", cursor: "Cursor" };
export type Agent = keyof typeof agents;
export const names = Object.keys(agents) as Agent[];

/** `text` is what connects the agent: a command, or for Cursor a part of its settings. Nothing in it is secret. The times are missing while the library does not say them. */
export interface Access { agent: Agent; text: string; since?: number; used?: number }
