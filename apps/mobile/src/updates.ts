import { reloadAsync, useUpdates } from "expo-updates";
import type { Data } from "@/data";

/** What the update service has brought. Nothing in a build without it. */
export function useAppUpdate(): Data["appUpdate"] {
  const { currentlyRunning: { createdAt, isEmbeddedLaunch }, isUpdatePending } = useUpdates();
  return { made: isEmbeddedLaunch ? undefined : createdAt, ready: isUpdatePending };
}

/** If the app cannot start anew now, the update comes with the next start. */
export const restart = () => void reloadAsync().catch(() => {});
