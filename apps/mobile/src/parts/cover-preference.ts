import { useData } from "@/data";

export function useIllustratedCovers(): boolean {
  const data = useData() as { coverSettings?: { enabled: boolean } };
  return data.coverSettings?.enabled ?? true;
}
