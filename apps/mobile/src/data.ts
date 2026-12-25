import type { Found, Problem as AddressProblem } from "@reslope/connections/check";
import type { Failure } from "@reslope/connections/sign-in";
import { createContext, useContext } from "react";

/** Why the app cannot use a server. `off`: nobody can sign in there. */
export interface Problem { problem: AddressProblem | "off"; address: string }
export type Checked = { found: Found } | Problem;

/** One account on one server. */
export interface Library {
  id: string;
  name: string;
  /** Its address has no encryption, so the app may use it only while the person allows that. */
  insecure: boolean;
}

/** Why nobody is signed in. `closed`: the browser went away without an answer. `no-browser`: the phone could not open one. */
export type SignInProblem = Failure | { ok: false; reason: "closed" | "no-browser" };

export interface SigningIn {
  /** Opens the system's browser and answers when the person is signed in or came back without that. Can be called again. */
  open(): Promise<{ ok: true; value: Library } | SignInProblem>;
  /** The person gave up. It can be too late: then `open` still answers with a library. */
  cancel(): void;
}

/** Everything a screen reads from or asks of the world outside it. The app fills it from the person's servers, and
    `src/samples` with sample data. A later screen adds what it needs here, and to both. */
export interface Data {
  /** Asks the server at an address as a person typed it whether the app can use it. */
  checkServer(address: string): Promise<Checked>;
  signIn(server: Found): SigningIn;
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
