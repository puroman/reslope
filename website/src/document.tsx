import { renderToString } from "react-dom/server";
import { Cloud, Home } from "./page";
import { AGENT_LINK, REPOSITORY } from "./content";

/* The files around the page. The page itself is in the HTML, so that it can be read without scripts and by search engines. */

const TITLE = "Reslope — Self-hosted workspace for AI-generated reports and apps";
const FACTS = {
  "@context": "https://schema.org",
  "@graph": [
    { "@type": "WebSite", name: "Reslope", url: "https://reslope.dev/", inLanguage: "en", mainEntity: { "@id": "https://reslope.dev/#software" } },
    {
      "@type": "SoftwareSourceCode", "@id": "https://reslope.dev/#software", name: "Reslope",
      description: "Self-hosted workspace for sharing and revising reports, slides, and apps with AI agents.",
      codeRepository: REPOSITORY, license: "https://opensource.org/license/mit", isAccessibleForFree: true,
    },
  ],
};

const head = (styles: string) => `<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<link rel="icon" href="icon.svg">
<link rel="preload" href="inter.woff2" as="font" type="font/woff2" crossorigin>
<style>@font-face{font-family:Inter;font-weight:100 900;font-display:swap;src:url(inter.woff2) format("woff2")}</style>
<link rel="stylesheet" href="${styles}">`;

/** `styles` and `script` are the names of the files, with a mark of what is in them. */
export const homePage = ({ styles, script }: { styles: string; script: string }) => `<!doctype html>
<html lang="en">
<head>
${head(styles)}
<title>${TITLE}</title>
<meta name="description" content="Share reports, slides, and apps made by AI agents. Collect feedback and keep every version at one link on your own server. Free and open source.">
<link rel="canonical" href="https://reslope.dev/">
<link rel="alternate" type="text/plain" href="${AGENT_LINK}" title="For agents">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Reslope">
<meta property="og:url" content="https://reslope.dev/">
<meta property="og:title" content="${TITLE}">
<meta property="og:description" content="One link for the pages, slides, and small tools your agents make. Comment together and keep every version on your own server.">
<meta property="og:image" content="https://reslope.dev/social.png?v=3">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="Reslope: All your artifacts, from any agent. Examples include a trip plan, chart, slides, and calendar.">
<meta name="twitter:card" content="summary_large_image">
<script type="application/ld+json">${JSON.stringify(FACTS)}</script>
<script defer src="analytics.js" data-project="phc_smFeAhKXC5Ci4pnK4jZPkVJQNK25Q2z99NwXXVwKRMDF"></script>
<script defer src="${script}"></script>
</head>
<body><div id="root">${renderToString(<Home />)}</div></body>
</html>
`;

/** What the server of the waitlist replaces with the form or its answer. */
export const SIGNUP = "<!--signup-->";
export const cloudPage = (styles: string) => `<!doctype html>
<html lang="en">
<head>
${head(styles)}
<title>Reslope Cloud · Join the waitlist</title>
</head>
<body>${renderToString(<Cloud signup={SIGNUP} />)}</body>
</html>
`;
