import { createContext, useContext } from "react";

/** Everything a screen reads from or asks of the world outside it. The app fills it from the person's servers, and
    `src/samples` with sample data. A later screen adds what it needs here, and to both. */
export interface Data {
  /** Adds the server at an address as a person typed it. Answers the new connection, or the named problem of the address. */
  addServer(address: string): Promise<unknown>;
}

const Context = createContext<Data | null>(null);

export const DataProvider = Context.Provider;

export function useData(): Data {
  const data = useContext(Context);
  if (!data) throw new Error("A screen needs a DataProvider around it");
  return data;
}
