import { router, useLocalSearchParams } from "expo-router";
import { SignIn } from "@/screens/sign-in";

/** Both ways out name where they lead, so a second quick press goes no further. */
export default function AddServer() {
  const { from } = useLocalSearchParams<{ from?: string }>();
  return <SignIn adding={{ onCancel: () => router.dismissTo(from === "library" ? "/" : "/settings"), onSignedIn: () => router.dismissTo("/") }} />;
}
