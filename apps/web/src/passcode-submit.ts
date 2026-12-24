import type { SubmitEventHandler } from "react";

/** `unavailable` is true after the server did not answer. */
export type PasscodeSubmit = { onSubmit?: SubmitEventHandler<HTMLFormElement>; unavailable: boolean };

/** The web app's passcode forms are plain forms that work without any script. The desktop build puts `desktop/passcode-submit.ts` here. */
export const usePasscodeSubmit = (): PasscodeSubmit => ({ unavailable: false });
