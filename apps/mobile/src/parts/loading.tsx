import { useEffect, useState } from "react";
import { ActivityIndicator, View } from "react-native";
import { t } from "@/i18n";

/** Nothing at first: most things are there before anybody misses them. With a `label` a screen reader hears at once what is coming. */
export function Loading({ label }: { label?: string }) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), 500);
    return () => clearTimeout(timer);
  }, []);
  return (
    <View accessible={label !== undefined} accessibilityLabel={label} className="flex-1 items-center justify-center">
      {slow && <ActivityIndicator accessibilityLabel={t("Loading…")} colorClassName="accent-text-secondary" />}
    </View>
  );
}
