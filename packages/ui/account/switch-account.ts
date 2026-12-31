import type { MountedPath } from "@reslope/contracts/mount-path";

type Menu = { leave: (switchAccount: boolean) => void; close(): void; path: MountedPath };
/** What "Switch account" does: here it signs out first. The desktop build puts `apps/web/src/desktop/switch-account.ts` here. */
export const switchAccount = ({ leave }: Menu) => leave(true);
/** Whether the account menu offers it. In the browser it stands only where the wrong account blocks the way: signing out already lets the person choose. */
export const switchInMenu: boolean = false;
export const signOut = ({ leave }: Menu) => leave(false);
