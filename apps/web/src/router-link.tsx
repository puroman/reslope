import type { ComponentPropsWithRef } from "react";
import { Link } from "react-router";

export function RouterLink({ href, ...props }: ComponentPropsWithRef<"a"> & { href: string; state?: unknown }) {
  return <Link to={href} {...props} />;
}
