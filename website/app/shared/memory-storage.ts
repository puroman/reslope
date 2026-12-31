/** Every frame keeps what it stores for as long as it is open. The apps on the page share one address with each other and with
 *  the site, so in the storage of the browser one frame would change the theme of the next, and a visitor would find old changes. */
for (const name of ["localStorage", "sessionStorage"] as const) {
  const kept = new Map<string, string>();
  const value: Storage = {
    get length() { return kept.size; },
    key: index => [...kept.keys()][index] ?? null,
    getItem: key => kept.get(key) ?? null,
    setItem: (key, text) => void kept.set(key, String(text)),
    removeItem: key => void kept.delete(key),
    clear: () => kept.clear(),
  };
  Object.defineProperty(window, name, { configurable: true, value });
}
export {};
