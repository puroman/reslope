import { shortAddress, type Found, type Problem as AddressProblem } from "@reslope/connections/check";
import type { Failure } from "@reslope/connections/sign-in";
import { createContext, useContext } from "react";

/** Why the app cannot use a server. `off`: nobody can sign in there. */
export interface Problem { problem: AddressProblem | "off"; address: string }
export type Checked = { found: Found } | Problem;

/** One account on one server. */
export interface Library {
  id: string;
  /** The server's. Two libraries can have the same one, also with the same person: see `tellApart`. */
  name: string;
  baseUrl: string;
  person: string;
  /** Empty if the server does not say it. */
  email: string;
  /** Its address has no encryption, so the app may use it only while the person allows that. */
  insecure: boolean;
}

/** What stands below a library's name in a list: whose it is, or its address if that is not enough. */
export function tellApart(library: Library, all: Library[]) {
  const { id, name, person, email, baseUrl, insecure } = library;
  const whose = email || person;
  return all.some(other => other.id !== id && other.name === name && (other.email || other.person) === whose)
    ? shortAddress({ baseUrl, allowInsecureHttp: insecure }) : whose;
}

/** Everybody who is signed in on this phone. */
export interface Accounts {
  libraries: Library[];
  /** The one on the screen. Only without any library there is none. */
  current?: Library;
  /** Different for every sign-in that brought `current` to the screen, and gone when the person switches. */
  arrival?: number;
}

/** Why nobody is signed in. `closed`: the browser went away without an answer. `no-browser`: the phone could not open one. */
export type SignInProblem = Failure | { ok: false; reason: "closed" | "no-browser" };

export interface SigningIn {
  /** Opens the system's browser and answers when the person is signed in or came back without that. Can be called again.
      The library is then in `accounts` and on the screen. */
  open(): Promise<{ ok: true } | SignInProblem>;
  /** The person gave up. It can be too late: then the library is there, but does not take the place of another one. */
  cancel(): void;
}

/** Everything a screen reads from or asks of the world outside it. The app fills it from the person's servers, and
    `src/samples` with sample data. A later screen adds what it needs here, and to both. */
export interface Data {
  /** Asks the server at an address as a person typed it whether the app can use it. */
  checkServer(address: string): Promise<Checked>;
  signIn(server: Found): SigningIn;
  accounts: Accounts;
  /** Switches to another library, also for the next start. */
  openLibrary(id: string): void;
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
