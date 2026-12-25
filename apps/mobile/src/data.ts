import type { Found, Problem as AddressProblem } from "@reslope/connections/check";
import { createContext, useContext } from "react";

/** Why the app cannot use a server. `off`: nobody can sign in there. */
export interface Problem { problem: AddressProblem | "off"; address: string }
export type Checked = { found: Found } | Problem;

/** Everything a screen reads from or asks of the world outside it. The app fills it from the person's servers, and
    `src/samples` with sample data. A later screen adds what it needs here, and to both. */
export interface Data {
  /** Asks the server at an address as a person typed it whether the app can use it. */
  checkServer(address: string): Promise<Checked>;
  /** The setting "Allow unencrypted servers". */
  allowsHttp: boolean;
  setAllowsHttp(on: boolean): void;
}

const Context = createContext<Data | null>(null);

export const DataProvider = Context.Provider;

export function useData(): Data {
  const data = useContext(Context);
  if (!data) throw new Error("A screen needs a DataProvider around it");
  return data;
}
