import { createContext, useContext, type ReactNode } from "react";

interface EditorServices {
  request: typeof fetch;
  navigate: (href: string) => void;
  replaceUrl: (href: string) => void;
  bindPreviewData: (frame: HTMLIFrameElement, versionId: string) => (() => void) | undefined;
}
const Services = createContext<EditorServices | null>(null);

export function EditorProvider({ value, children }: { value: EditorServices; children: ReactNode }) {
  return <Services.Provider value={value}>{children}</Services.Provider>;
}

export function useEditorServices() {
  const services = useContext(Services);
  if (!services) throw new Error("Missing editor services");
  return services;
}
