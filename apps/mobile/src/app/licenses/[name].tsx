import { Redirect, useLocalSearchParams } from "expo-router";
import { readLicenses } from "@/licenses";
import { License } from "@/screens/licenses";

export default function LicensePage() {
  const { name } = useLocalSearchParams<{ name: string }>();
  return readLicenses().parts.some(part => part.name === name) ? <License name={name} /> : <Redirect href="/licenses" />;
}
