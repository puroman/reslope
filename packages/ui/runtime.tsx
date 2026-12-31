import { BRAND_MARK, SITE_NAME } from "@reslope/contracts/brand-card";
import { createJsonRequest } from "./http";
import { pageFetch } from "./page-account";
import type { MountedPath } from "@reslope/contracts/mount-path";
import { createContext, useContext, useMemo, type ReactNode, type ComponentType, type AnchorHTMLAttributes } from "react";

import type { Locale, Translator } from "@reslope/contracts/i18n";

/** `state` is for a router. A plain link leaves it out. */
export type UiLink = ComponentType<AnchorHTMLAttributes<HTMLAnchorElement> & { href: string; state?: unknown }>;
const MountedAnchor: UiLink = ({ href, state: _state, ...props }) => {
  const { path } = useUi();
  return <a {...props} href={path(href)} />;
};

const defaultFetch: typeof fetch = (input, init) => globalThis.fetch(input, init);
const identityPath: MountedPath = path => path;
const english: Translator = (text, values) => text.replace(/\{(\w+)\}/g, (match, key) => String(values?.[key] ?? match));
const emptyDomains: readonly string[] = [];
/* Marks that turn the direction of the text around them. Nobody can see them in a name. */
const DIRECTION_MARKS = /[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;
const UiContext = createContext({ siteName: SITE_NAME as string, mark: BRAND_MARK as string, Link: MountedAnchor as UiLink, t: english, path: identityPath, json: createJsonRequest(identityPath), request: defaultFetch, locale: "en" as Locale, emailDomains: emptyDomains });

export function UiProvider({ siteName, mark, t, path, Link = MountedAnchor, locale = "en", emailDomains = emptyDomains, children }: {
  siteName?: string; /** The installation's sign: an SVG path in a box of 24 by 24. */ mark?: string; t: Translator; path: MountedPath; Link?: UiLink; locale?: Locale; emailDomains?: readonly string[]; children: ReactNode;
}) {
  const parent = useUi();
  const json = useMemo(() => createJsonRequest(path), [path]);
  const request = useMemo<typeof fetch>(() => (input, init) =>
    typeof input === "string" ? pageFetch(path(input), init) : globalThis.fetch(input, init), [path]);
  return <UiContext.Provider value={{ siteName: siteName?.replace(DIRECTION_MARKS, "") ?? parent.siteName, mark: mark ?? parent.mark, Link, t, path, json, request, locale, emailDomains }}>{children}</UiContext.Provider>;
}

export function useUi() { return useContext(UiContext); }
