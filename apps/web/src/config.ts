export function readWebApiBaseUrl(value = process.env.RESLOPE_API_BASE_URL): string {
  const base = value?.trim();
  if (!base) throw new Error("RESLOPE_API_BASE_URL is required for standalone web");

  const url = URL.parse(base);
  if (!url || !/^https?:\/\/[^/@\\]/i.test(base) || url.username || url.password || /[?#\\\s]/.test(base)) {
    throw new Error("RESLOPE_API_BASE_URL must be an HTTP(S) URL without credentials, a query, or a fragment");
  }
  return base.replace(/\/+$/, "");
}

export function readWebPublicBase(
  basePath = process.env.RESLOPE_BASE_PATH ?? "",
  publicUrl = process.env.RESLOPE_PUBLIC_URL,
): URL | undefined {
  if (!/^(?:\/[a-zA-Z0-9_-]+)*$/.test(basePath) || /^(?:\/_web|\/explore|\/healthz)(?:\/|$)/i.test(basePath)) {
    throw new Error("Invalid RESLOPE_BASE_PATH");
  }
  if (!publicUrl) return undefined;

  const publicBase = URL.parse(publicUrl);
  if (!publicBase || !["http:", "https:"].includes(publicBase.protocol) || publicBase.username || publicBase.password ||
    publicBase.search || publicBase.hash || publicBase.pathname.replace(/\/$/, "") !== basePath) {
    throw new Error("RESLOPE_PUBLIC_URL must be an HTTP(S) URL matching RESLOPE_BASE_PATH");
  }
  return publicBase;
}
