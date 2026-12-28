/** How the interface looks, which stays on this computer. Anything else can belong to the person, also what a later version stores. */
export const looks = ["theme", "view", "rail-collapsed", "reader-indicator", "activity-size", "activity-side", "comments-closed-told"].map(name => "reslope:" + name);

/** Runs in the interface's own frame after a sign-out: takes away what the person wrote and opened, and tells the page to store no draft again. See `draft-storage.ts` of the interface. */
export const forgetScript = `{
  window.reslopeSignedOut = true;
  for (const key of Object.keys(localStorage)) if (!${JSON.stringify(looks)}.includes(key)) localStorage.removeItem(key);
  sessionStorage.clear();
  true;
}`;
