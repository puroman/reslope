/** What `setup.mjs` puts in place of the phone. */
declare const announced: string[];
declare const phone: {
  files: Map<string, string>;
  fetch: (address: string, init: RequestInit) => Promise<Response>;
  /** Nothing can be written any more. */
  full?: boolean;
  /** The app is ended in the middle of moving a file. */
  ends?: boolean;
};
