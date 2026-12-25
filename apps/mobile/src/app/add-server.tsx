import { router } from "expo-router";
import { SignIn } from "@/screens/sign-in";

/** Both ways out name where they lead, so a second quick press goes no further. */
export default function AddServer() {
  return <SignIn adding={{ onCancel: () => router.dismissTo("/settings"), onSignedIn: () => router.dismissTo("/") }} />;
}
