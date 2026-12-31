import type { Ground, Screen } from "./kit";
import type { SceneName } from "./pictures";

/* What the site says in more than one place, and what the app under the headline shows. */

export interface Mode { word: string; label: string; ground: Ground; scene: SceneName; screen: Screen; to: string }
/** The word in the headline, the slope behind the app, and the screen that the app opens. */
export const MODES: readonly Mode[] = [
  { word: "slop", label: "Library", ground: "sun", scene: "noon", screen: "library", to: "/" },
  { word: "apps", label: "Apps", ground: "plum", scene: "dawn", screen: "apps", to: "/s/mobile-gesture-spec" },
  { word: "dashboards", label: "Dashboards", ground: "sky", scene: "night", screen: "dashboards", to: "/s/dark-canvas-telemetry" },
  { word: "templates", label: "Templates", ground: "clay", scene: "dusk", screen: "templates", to: "/#templates" },
  { word: "docs", label: "Docs", ground: "meadow", scene: "noon", screen: "docs", to: "/s/cli-reference-guide" },
];

export const AGENTS = {
  mcp: { label: "MCP", command: "claude mcp add --transport http reslope https://your-server/mcp" },
  cli: { label: "Command line", command: "reslope publish report.html --visibility team" },
  http: { label: "HTTP", command: 'curl -H "Authorization: Bearer $TOKEN" https://your-server/api/v1/artifacts' },
} as const;

/** The commands of the main guide. `website/check.mjs` compares them with README.md. */
export const HOST = [
  "git clone https://github.com/puroman/reslope.git &&",
  "cd reslope &&",
  "install -m 600 .env.example .env &&",
  "make doctor && make build && make up",
].join("\n");

export const AGENT_LINK = "https://reslope.dev/llms.txt";
/** The waitlist has a server of its own, because this site is only files. See website/cloud. */
export const CLOUD = "https://reslope.space/";
export const REPOSITORY = "https://github.com/puroman/reslope";
export const doc = (path: string) => `${REPOSITORY}/blob/main/${path}`;
export const folder = (path: string) => `${REPOSITORY}/tree/main/${path}`;
