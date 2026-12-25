import { useLocalSearchParams } from "expo-router";
import { License } from "@/screens/licenses";

export default function LicensePage() {
  return <License name={useLocalSearchParams<{ name: string }>().name} />;
}
