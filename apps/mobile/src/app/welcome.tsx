import { Redirect } from "expo-router";
import { useData } from "@/data";
import { SignIn } from "@/screens/sign-in";

/** The first run. It is a page of its own, because an iPhone gives a menu the wrong width in a header that is already on the screen. */
export default function Welcome() {
  return useData().accounts.current ? <Redirect href="/" /> : <SignIn />;
}
