import type { Placement } from "./shortcuts";

/** The platform files replace this in native builds. */
export const placement: Placement = {
  supported: async () => false,
  request: async () => "unsupported",
  disable: async () => {},
};
export const watchActions = (_receive: (key: string) => void): (() => void) => () => {};
