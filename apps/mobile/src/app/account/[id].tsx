import { Redirect, router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { useData } from "@/data";
import { Account } from "@/screens/account";

export default function AccountPage() {
  const { id } = useLocalSearchParams<{ id: string }>(), { libraries } = useData().accounts;
  // After the sign-out it stays on the page until that has slid away.
  const [library] = useState(() => libraries.find(each => each.id === id));
  return library ? <Account library={library} onSignedOut={() => router.dismissTo("/")} /> : <Redirect href="/" />;
}
