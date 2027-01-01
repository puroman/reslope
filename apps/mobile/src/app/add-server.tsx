import { readLink } from "@reslope/connections/browser-link";
import { router, useLocalSearchParams } from "expo-router";
import { useRef } from "react";
import { useData } from "@/data";
import { takeLink } from "@/from-browser";
import { useBusy } from "@/parts/busy";
import { SignIn } from "@/screens/sign-in";
import { stayInBrowser } from "@/web-address";

/** Both ways out name where they lead, so a second quick press goes no further. Only "Cancel" after a link goes back to whatever page is below, once. */
export default function AddServer() {
  const { address, link, from } = useLocalSearchParams<{ address?: string; link?: string; from?: string }>();
  const { openLink } = useData();
  const page = link && readLink(link, "dev.reslope.app");
  const left = useRef(false);
  useBusy();
  const cancel = () => {
    if (!left.current) router.back();
    left.current = true;
  };
  const browse = () => {
    if (!page || left.current) return;
    cancel();
    void openLink(stayInBrowser(page.address));
  };
  return <SignIn adding={link ? {
    address, onCancel: cancel, onBrowser: page ? browse : undefined, onSignedIn: () => { toStart(); takeLink(link, true); },
  } : { onCancel: () => router.dismissTo(from === "library" ? "/" : "/settings"), onSignedIn: () => router.dismissTo("/") }} />;
}

/** A link from the browser to a server that is not here yet can open this over the welcome page, which finds the library by itself. */
function toStart() {
  if (router.canDismiss()) router.dismissAll();
}
