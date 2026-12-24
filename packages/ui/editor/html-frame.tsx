import type { ComponentProps } from "react";

export type HtmlFrameProps = Omit<ComponentProps<"iframe">, "src" | "srcDoc" | "sandbox"> & {
  html: string;
  /** SECURITY: never `allow-same-origin`. Without an origin the HTML cannot reach the page, its cookies or the API. */
  sandbox: string;
};

/** Shows untrusted HTML. The desktop build puts `apps/web/src/desktop/html-frame.tsx` here. */
export function HtmlFrame({ html, ...props }: HtmlFrameProps) {
  return <iframe {...props} srcDoc={html} />;
}
