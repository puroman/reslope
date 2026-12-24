import type { SubmitEventHandler } from "react";

/** The web app's passcode forms are plain forms that work without any script. The desktop build puts `desktop/passcode-submit.ts` here. */
export const usePasscodeSubmit = (): SubmitEventHandler<HTMLFormElement> | undefined => undefined;
