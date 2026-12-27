/** Asks the interface, in its own frame, as a browser does before it leaves a page: whoever holds something that would be lost stops the event. Nothing is left by it. */
export const unfinishedScript = `{
  const leaving = new Event("beforeunload", { cancelable: true });
  dispatchEvent(leaving);
  leaving.defaultPrevented;
}`;

/** Whether a page holds something that is not finished. `run` runs a script in it. A page that hangs, fails or says anything else holds nothing up. */
export function isUnfinished(run: (script: string) => Promise<unknown>, patience = 500) {
  let late: ReturnType<typeof setTimeout>;
  const silent = new Promise<false>(done => { late = setTimeout(() => done(false), patience); });
  return Promise.race([run(unfinishedScript).then(answer => answer === true, () => false), silent]).finally(() => clearTimeout(late));
}
