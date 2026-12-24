import { useUi } from "@reslope/ui/runtime";
import { useLocation } from "react-router";
import { OpenInBrowser } from "./open-in-browser";

export { SignInLinks } from "../approval";

/** Takes the place of `../approval.tsx`. Another program asks for access in the browser, and that is where it gets its answer. */
export function AuthorizationPage() {
  const { t } = useUi(), { search } = useLocation();
  return <OpenInBrowser title={t("Connect an application")} href={"/oauth/authorize" + search} />;
}
