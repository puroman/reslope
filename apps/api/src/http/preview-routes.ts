import { serveStatic } from "hono/bun";
import { Hono, type Context } from "hono";
import { GET as thumbnail } from "@/lib/application/thumbnail";
import { GET as artifactIcon } from "@/lib/application/artifact-icon";
import { thumbnailRender } from "@/lib/application/thumbnail-render";
import { GET as preview } from "@/lib/application/preview-file";

export function previewRoutes(basePath: string) {
  const app = new Hono();
  const entry = "/api/preview/:slug";
  for (const path of [entry, entry + "/", entry + "/:asset{.+}"]) {
    app.get(path, (c: Context) => {
      const { slug, asset } = c.req.param();
      const relative = asset?.replace(/\/$/, "");
      return preview(c.req.raw, { params: Promise.resolve({ slug, path: relative?.split("/") }) });
    });
    const allow = "GET, HEAD, OPTIONS";
    app.options(path, () => new Response(null, { status: 204, headers: { allow } }));
    app.all(path, () => new Response(null, { status: 405, headers: { allow } }));
  }

  app.on(["GET", "POST"], "/api/thumbnail-render/:slug", c => thumbnailRender(c.req.raw, c.req.param("slug")));
  app.get("/api/icons/:slug", c => artifactIcon(c.req.raw, c.req.param("slug")));
  app.get("/api/thumbnails/:slug", c => thumbnail(c.req.raw, { params: Promise.resolve({ slug: c.req.param("slug") }) }));

  const vendor = "/vendor/pdfjs";
  app.use(vendor + "/*", async (c, next) => {
    await next();
    if (!c.res.ok) return;
    c.header("Access-Control-Allow-Origin", "*");
    c.header("Cache-Control", "public, max-age=3600");
    c.header("X-Content-Type-Options", "nosniff");
  });
  app.get(vendor + "/*", serveStatic({
    root: "./public/vendor/pdfjs",
    rewriteRequestPath: path => path.slice((basePath + vendor).length),
  }));
  return app;
}
