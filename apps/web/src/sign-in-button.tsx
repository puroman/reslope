import type { Translator } from "@reslope/contracts/i18n";
import { switchAccount } from "@reslope/ui/account/switch-account";
import { Button } from "@reslope/ui/design";
import { useUi } from "@reslope/ui/runtime";
import { useState, type ComponentProps } from "react";
import { loginPath, mountedPath } from "./paths";

/** Signs in, or signs out and in as `another` account, and comes back to this address. */
export function SignInButton({ another, basename, t, returnTo, guest, ...look }: { another: boolean; basename: string; t: Translator; returnTo?: string; guest?: boolean }
  & Pick<ComponentProps<typeof Button>, "variant" | "size" | "className">) {
  const { path } = useUi();
  const [status, setStatus] = useState<"idle" | "busy" | "failed">("idle");
  async function signIn(another: boolean) {
    setStatus("busy");
    try {
      const target = returnTo ?? location.pathname + location.search + location.hash;
      const href = loginPath(target, guest) + (another ? "&switch_account=1" : "");
      if (another) {
        const logout = await fetch(mountedPath(basename, "/api/v1/auth/logout"), { method: "POST", credentials: "same-origin", cache: "no-store" });
        if (!logout.ok || (await logout.json()).ok !== true) throw new Error("Sign-out failed");
      }
      location.assign(mountedPath(basename, href));
    } catch {
      setStatus("failed");
    }
  }
  return <>
    <Button {...look} disabled={status === "busy"}
      onClick={() => another ? switchAccount({ leave: another => void signIn(another), close() {}, path }) : void signIn(false)}>{another ? t("Switch account") : t("Sign in")}</Button>
    {status === "failed" && <p role="alert">{t("Could not sign out. Try again.")}</p>}
  </>;
}
