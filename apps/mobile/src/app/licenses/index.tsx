import { router } from "expo-router";
import { LicenseList } from "@/screens/licenses";

export default function LicensesPage() {
  return <LicenseList onPart={name => router.navigate({ pathname: "/licenses/[name]", params: { name } })} />;
}
