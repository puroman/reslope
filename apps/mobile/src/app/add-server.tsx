import { router, useLocalSearchParams } from "expo-router";
import { useRef } from "react";
import { takeLink } from "@/from-browser";
import { useBusy } from "@/parts/busy";
import { SignIn } from "@/screens/sign-in";

/** Both ways out name where they lead, so a second quick press goes no further. Only "Cancel" after a link goes back to whatever page is below, once. */
export default function AddServer() {
  const { address, link, from } = useLocalSearchParams<{ address?: string; link?: string; from?: string }>();
  const left = useRef(false);
  useBusy();
  const cancel = () => {
    if (!left.current) router.back();
    left.current = true;
  };
  return <SignIn adding={link ? { address, onCancel: cancel, onSignedIn: () => { toStart(); takeLink(link, true); } } : { onCancel: () => router.dismissTo(from === "library" ? "/" : "/settings"), onSignedIn: () => router.dismissTo("/") }} />;
}

/** A link from the browser to a server that is not here yet can open this over the welcome page, which finds the library by itself. */
function toStart() {
  if (router.canDismiss()) router.dismissAll();
}
