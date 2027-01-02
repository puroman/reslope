import identity from "./identity.json";
import type { PublicInstance } from "./instance";

export const SITE_COLOR = identity.color;
export const SITE_THEME = identity.theme;
export const SITE_NAME = identity.name;
/** The sign of an installation, in a box of 24 by 24: one SVG path in the color of the text, or paths with their own colors from back to front. */
export type Mark = string | readonly { path: string; color: string }[];
export const BRAND_MARK: Mark = identity.mark;
/** A build with a sign of its own says so to the apps, because they know only ours. */
export const builtInLook = (mark: Mark = BRAND_MARK): Pick<PublicInstance, "color" | "theme" | "mark"> => typeof mark === "string" ? { color: SITE_COLOR, theme: SITE_THEME as PublicInstance["theme"], mark } : {};
export const BRAND_CARD_PATH = "/brand/social.png";
export const BRAND_CARD_SIZE = { width: 1200, height: 630 } as const;
export const CARD_IMAGE_SEGMENT = "og-image.png";

/** Only our own name and mark are in the large card. */
export function instanceBrand(displayName = SITE_NAME, mark?: string) {
  const named = displayName === SITE_NAME, bundled = named && !mark;
  return {
    displayName,
    shortName: named ? identity.shortName : displayName,
    socialImage: bundled ? BRAND_CARD_PATH : "/icon.png",
    socialSize: bundled ? BRAND_CARD_SIZE : { width: 256, height: 256 },
  };
}

const LINK_PREVIEW_BOT = /Slackbot-LinkExpanding|Slack-ImgProxy|facebookexternalhit|Facebot|Twitterbot|LinkedInBot|TelegramBot|WhatsApp\/|Discordbot|SkypeUriPreview|Notion|redditbot|Pinterestbot|Embedly|Iframely|vkShare|Mastodon|Bluesky|Cardyb|Google-PageRenderer|Mattermost|RocketChat|Zoom(?:Bot)?\s?Embed|MicrosoftPreview/i;

export function isLinkPreviewBot(userAgent: string | null | undefined): boolean {
  return Boolean(userAgent && LINK_PREVIEW_BOT.test(userAgent));
}
