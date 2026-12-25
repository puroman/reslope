import { router } from "expo-router";
import { Settings } from "@/screens/settings";

export default function SettingsPage() {
  return <Settings onAddServer={() => router.navigate("/add-server")} />;
}
