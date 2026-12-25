import { useUi } from "@reslope/ui/runtime";
import { useLocation } from "react-router";
import { OpenInBrowser } from "./open-in-browser";

/** Takes the place of `../device-approval.tsx`. The code is approved in the browser. */
export function DeviceActivationPage() {
  const { t } = useUi(), { search } = useLocation();
  return <OpenInBrowser title={t("Device authorization")} href={"/activate" + search} />;
}
