import { Redirect } from "expo-router";
import { useData } from "@/data";
import { SignIn } from "@/screens/sign-in";
import { SignedOut } from "@/screens/signed-out";

/** The first run. It is a page of its own, because an iPhone gives a menu the wrong width in a header that is already on the screen. */
export default function Welcome() {
  const { current, unreadable } = useData().accounts;
  return current || unreadable ? <Redirect href="/" /> : <><SignIn /><SignedOut /></>;
}
