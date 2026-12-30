import { useData, type Library } from "@/data";

export function useIllustratedCovers(library: Library): boolean {
  const { accounts, coverSettings } = useData();
  return accounts.current?.id === library.id ? coverSettings.enabled : coverSettings.enabledFor?.(library) ?? false;
}
