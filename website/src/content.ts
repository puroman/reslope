import type { Ground, Screen } from "./kit";
import type { Picture, SceneName } from "./pictures";

/* What the site says in more than one place, and what the 3-step hero plays for each mode. */

export interface Story {
  chat: {
    agent: string;
    ask: string;
    thought: string;
    built: string;
    artifact: string;
    send: string;
    done: string;
  };
  desktop?: {
    feature: Picture;
    kind: "modal" | "popover" | "drawer" | "screen";
    alt: string;
    caption: string;
  };
  mobile: {
    caption: string;
  };
}

export interface Mode {
  word: string;
  label: string;
  ground: Ground;
  scene: SceneName;
  screen: Screen;
  to: string;
  phoneTo: string;
  showcase?: { href: string; label: string };
  story: Story;
}

/** The word in the headline, the slope behind the stage, and the 3-step story (chat -> desktop -> phone). */
export const MODES: readonly Mode[] = [
  {
    word: "slop",
    label: "Library",
    ground: "sun",
    scene: "noon",
    screen: "library",
    to: "/",
    phoneTo: "/s/croissant-cup",
    story: {
      chat: {
        agent: "ChatGPT",
        ask: "Build a workout race app for me and 3 friends — first to 5 days picks Saturday’s bakery",
        thought: "Thought for 5s",
        built: "Built The Croissant Cup with set timer, lifts & club race.",
        artifact: "The Croissant Cup",
        send: "send to reslope and share with Maya & Leo",
        done: "Published and shared with Maya and Leo as editors.",
      },
      desktop: {
        feature: "share",
        kind: "modal",
        alt: "Share dialog inviting Maya, Leo, and Priya to The Croissant Cup",
        caption: "Shared with the club",
      },
      mobile: {
        caption: "Fullscreen on iPhone",
      },
    },
  },
  {
    word: "apps",
    label: "Apps",
    ground: "plum",
    scene: "dawn",
    screen: "apps",
    to: "/?folder=fld_apps",
    phoneTo: "/s/croissant-cup",
    story: {
      chat: {
        agent: "Claude",
        ask: "Add Saturday bakery standings to The Croissant Cup",
        thought: "Thought for 6s",
        built: "Updated The Croissant Cup with live sets, timer & Cup race.",
        artifact: "The Croissant Cup",
        send: "save it in My Sloppy Apps so Leo can review",
        done: "Added to My Sloppy Apps — comments are open on v2.",
      },
      desktop: {
        feature: "comments",
        kind: "popover",
        alt: "Anchored comment thread between Leo and Maya",
        caption: "Anchored review comments",
      },
      mobile: {
        caption: "Live club leaderboard",
      },
    },
  },
  {
    word: "games",
    label: "Games",
    ground: "night",
    scene: "dusk",
    screen: "games",
    to: "/?folder=fld_games",
    phoneTo: "/s/neon-reaper",
    showcase: { href: "neon-reaper.html", label: "Full game & prompt" },
    story: {
      chat: {
        agent: "Codex",
        ask: "Build a cyberpunk game for Friday night. Give me a neon blade and a red mech on my side.",
        thought: "Thought for 7s",
        built: "Break three pylons in the night market to reach the boss.",
        artifact: "Neon Reaper",
        send: "Add touch controls and share it with the crew",
        done: "Saved to Games and shared. Play by touch or with a keyboard.",
      },
      mobile: { caption: "Dash and slash by touch" },
    },
  },
  {
    word: "dashboards",
    label: "Dashboards",
    ground: "sky",
    scene: "night",
    screen: "dashboards",
    to: "/s/dark-canvas-telemetry",
    phoneTo: "/s/dark-canvas-telemetry",
    story: {
      chat: {
        agent: "Codex",
        ask: "Make a dark telemetry dashboard with hourly refresh",
        thought: "Thought for 4s",
        built: "Built Runtime Telemetry with a scheduled connector.",
        artifact: "Runtime Telemetry",
        send: "send to my reslope",
        done: "Live in Reslope — refreshing automatically every hour.",
      },
      desktop: {
        feature: "live",
        kind: "drawer",
        alt: "Scheduled live data sources and refresh status",
        caption: "Scheduled live refresh",
      },
      mobile: {
        caption: "Adaptive dark canvas",
      },
    },
  },
  {
    word: "templates",
    label: "Templates",
    ground: "clay",
    scene: "dusk",
    screen: "templates",
    to: "/#templates",
    phoneTo: "/s/launch-checklist-live",
    story: {
      chat: {
        agent: "Claude Code",
        ask: "Save our release readiness checklist as a team template",
        thought: "Thought for 5s",
        built: "Built Release 0.5 Launch Readiness with shared state.",
        artifact: "Release 0.5 Checklist",
        send: "publish to workspace templates",
        done: "Saved in Templates — anyone can fork a private copy.",
      },
      desktop: {
        feature: "allow",
        kind: "modal",
        alt: "Agent authorization prompt for connecting to Reslope",
        caption: "Connected via MCP",
      },
      mobile: {
        caption: "Live shared checklist",
      },
    },
  },
  {
    word: "docs",
    label: "Docs",
    ground: "meadow",
    scene: "noon",
    screen: "docs",
    to: "/s/cli-reference-guide",
    phoneTo: "/s/cli-reference-guide",
    story: {
      chat: {
        agent: "Cursor",
        ask: "Publish the CLI field guide and mark v2 official",
        thought: "Thought for 4s",
        built: "Uploaded CLI Field Guide with command reference.",
        artifact: "CLI Field Guide",
        send: "index it for team and agent search",
        done: "Indexed in Reslope for teammates and MCP search.",
      },
      desktop: {
        feature: "search",
        kind: "screen",
        alt: "Search results across pages, PDFs, and decks",
        caption: "Full-text & MCP search",
      },
      mobile: {
        caption: "Readable edge-to-edge",
      },
    },
  },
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
export const REPOSITORY = "https://github.com/puroman/reslope";
export const doc = (path: string) => `${REPOSITORY}/blob/main/${path}`;
export const folder = (path: string) => `${REPOSITORY}/tree/main/${path}`;
