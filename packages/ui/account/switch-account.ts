import type { MountedPath } from "@reslope/contracts/mount-path";

type Menu = { leave: (switchAccount: boolean) => void; close(): void; path: MountedPath };
/** What "Switch account" in the account menu does: here it signs out first. The desktop build puts `apps/web/src/desktop/switch-account.ts` here. */
export const switchAccount = ({ leave }: Menu) => leave(true);
export const signOut = ({ leave }: Menu) => leave(false);
