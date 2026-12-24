import { Redirect } from "expo-router";

/** Development builds only. A release build drops the first branch and with it everything in `src/samples`, which
    `test/release.test.mts` checks. */
export default __DEV__
  ? (require("@/samples/state") as typeof import("@/samples/state")).State
  : function NoState() { return Redirect({ href: "/" }); };
