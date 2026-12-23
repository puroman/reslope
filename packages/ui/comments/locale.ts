import { useUi } from "../runtime";
export function useT() { return useUi().t; }
export function useLocale() { return useUi().locale; }
