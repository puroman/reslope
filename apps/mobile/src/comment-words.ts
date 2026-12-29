import { COMMENT_LIMITS } from "@reslope/contracts/discussions/contracts";

/** The longest that the server's script for comments says at once, as text: more than a place can have, also if each of its characters is written with six. */
export const longestWord = 6 * (COMMENT_LIMITS.quote + COMMENT_LIMITS.selector + 2048) + 1024;

/** And where all the pins are that it may be asked for: 300 of them take about 36 KB. */
export const longestPlaces = 64 * 1024;
