import { readLink as read } from "@reslope/connections/browser-link";

/** "Open in the app" on a page in the browser. The parser is one for both apps. */
export { accountsFor } from "@reslope/connections/browser-link";
export const scheme = "dev.reslope.desktop";
export const readLink = (text: string) => read(text, scheme);

/** The link among the words that a program was started with. */
export const linkIn = (words: string[]) => words.find(word => word.startsWith(scheme + ":"));

/** The words for a new app after this one: those of this start without its link, and the link that this app can no longer open. */
export const wordsAgain = (words: string[], link?: string) => [...words.filter(word => !linkIn([word])), ...(link ? [link] : [])];
