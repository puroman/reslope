import { uuid } from "./shell/core/format";

export const browserRandomId = () => typeof crypto.randomUUID === "function"
  ? crypto.randomUUID() : uuid(crypto.getRandomValues(new Uint8Array(16)));
