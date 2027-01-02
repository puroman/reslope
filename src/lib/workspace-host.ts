// On Reslope Cloud the app of each workspace has its own address. What a request there makes and shows belongs to that workspace alone.
import { AsyncLocalStorage } from "node:async_hooks";

export interface WorkspaceHost { id: string; name: string; origin: string }
const current = new AsyncLocalStorage<WorkspaceHost>();
/** Null on the main address of the app, and for work without a request. */
export const workspaceHost = () => current.getStore() ?? null;
/** A provider that signs people in knows one address to come back to. So the name of the workspace travels with the state, and the main address sends the browser on. */
export const travellingState = (state: string) => { const workspace = workspaceHost(); return workspace ? `${state}~${workspace.name}` : state; };
export const onWorkspaceHost = <T>(workspace: WorkspaceHost, run: () => T): T => current.run(workspace, run);
/** For a list of artifacts. Who may see one is decided as everywhere else, and this leaves out the other workspaces. */
export function workspaceSql(column = "s.tenant_id") {
  const host = workspaceHost();
  if (!host) return "";
  if (!/^[\w-]+$/.test(host.id)) throw new Error("Unexpected ID of a workspace");
  return ` AND ${column}='${host.id}'`;
}
