import { router } from "expo-router";
import { Settings } from "@/screens/settings";

export default function SettingsPage() {
  return <Settings onAccount={id => router.navigate(`/account/${id}`)} onAddServer={() => router.navigate("/add-server")} onLicenses={() => router.navigate("/licenses")} />;
}
