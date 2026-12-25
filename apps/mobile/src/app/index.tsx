import { router } from "expo-router";
import { useData } from "@/data";
import { Library } from "@/screens/library";
import { SignIn } from "@/screens/sign-in";

/** The library that the person had open last, or the way to a first one. */
export default function Start() {
  const { current, arrival } = useData().accounts;
  if (!current) return <SignIn />;
  // With a key for each account, nothing of one can stay on the screen or arrive in another.
  return <Library key={`${current.id} ${arrival ?? ""}`} library={current} signedIn={arrival !== undefined} onSettings={() => router.navigate("/settings")} />;
}
