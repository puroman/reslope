import { SQL } from "bun";

/** What `bun website/build.mts` puts here for the waitlist. */
const dist = import.meta.dir + "/dist/";
const template = await Bun.file(dist + "index.html").text();
const assets = new Map(["icon.svg", "inter.woff2", "inter-license.txt", "site.css", "img/dawn.webp", "img/dusk.webp", "img/dawn-1200.webp", "img/dusk-1200.webp"].map(path => ["/" + path, Bun.file(dist + path)]));
const form = `<form method="post" action="/waitlist">
<input class="mkt-field" aria-label="Email address" type="email" name="email" autocomplete="email" placeholder="you@example.com" required maxlength="254">
<button class="mkt-pill">Join the waitlist</button></form>`;

function page(message = "", status = 200) {
  const signup = (message ? `<p role="status">${message}</p>` : "") + (status === 201 ? "" : form);
  return new Response(template.replace("<!--signup-->", signup), {
    status, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store",
      "Content-Security-Policy": "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; form-action 'self'; base-uri 'none'" },
  });
}

export function start(sql, port = 0) {
  return Bun.serve({
    hostname: "127.0.0.1", port, maxRequestBodySize: 2048,
    async fetch(request) {
      const path = new URL(request.url).pathname;
      if (request.method === "GET" || request.method === "HEAD") {
        if (path === "/") return page();
        if (assets.has(path)) return new Response(assets.get(path));
      }
      if (path !== "/waitlist" || request.method !== "POST") return new Response(null, {status:404});
      if (request.headers.get("sec-fetch-site") === "cross-site") return new Response(null, {status:403});
      const email = new URLSearchParams(await request.text()).get("email")?.trim().toLowerCase();
      if (!email || email.length > 254 || !/^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/.test(email))
        return page("Enter a valid email address.", 400);
      try {
        await sql`INSERT INTO cloud_waitlist (email) VALUES (${email}) ON CONFLICT DO NOTHING`;
        return page("You’re on the list. We’ll email you when Reslope Cloud opens.", 201);
      } catch {
        return page("We couldn’t save your email. Please try again later.", 503);
      }
    },
  });
}

if (import.meta.main) {
  if (!process.env.WAITLIST_DATABASE_URL) throw new Error("Set WAITLIST_DATABASE_URL");
  start(new SQL(process.env.WAITLIST_DATABASE_URL), Number(process.env.PORT || 4310));
}
