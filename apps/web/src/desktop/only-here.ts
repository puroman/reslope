/** Takes the place of `packages/ui/sharing/only-here.ts`. The desktop app gives the library on this computer a name of its own (`domain` in `apps/desktop/src/local/library.ts`), and no other page has one like it. */
export const onlyHere = () => window.location.hostname.endsWith(".reslope.localhost");
