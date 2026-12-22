import { appBasePath } from "@/lib/app-path";

export { AUTH_CHANGE_COOKIE } from "@reslope/contracts/session-change";
export const authChangeCookiePath = () => appBasePath() || "/";
