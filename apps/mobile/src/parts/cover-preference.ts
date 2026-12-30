import { useData } from "@/data";

export const useIllustratedCovers = (): boolean => useData().coverSettings.enabled;
