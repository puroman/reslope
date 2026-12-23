import { LucideProvider as BaseLucideProvider } from "lucide-react";
import type { ReactNode } from "react";

export function LucideProvider({ children }: { children: ReactNode }) {
  return <BaseLucideProvider size={16} strokeWidth={1.75}>{children}</BaseLucideProvider>;
}
