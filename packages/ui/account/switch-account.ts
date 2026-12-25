import type { MountedPath } from "@reslope/contracts/mount-path";

/** What "Switch account" in the account menu does: here it signs out first. The desktop build puts `apps/web/src/desktop/switch-account.ts` here. */
export const switchAccount = ({ leave }: { leave: (switchAccount: boolean) => void; close(): void; path: MountedPath }) => leave(true);
