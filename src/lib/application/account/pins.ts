import { json } from "../../api-http";
import { commitSignedIn } from "../../authorized-commit";
import { importLocalPins, listPinnedSlugs, pinSiteForUser, unpinSiteForUser } from "../../user-pins";
import { input, operation } from "./filing";

type Item = { params: Promise<{ slug: string }> };

export const GET = operation(false, async ({ userId }) => json({ slugs: await listPinnedSlugs(userId) }));
export const POST = operation(true, async (session, request) => {
  const { slugs } = await input(request) as { slugs?: unknown };
  const names = Array.isArray(slugs) ? slugs.filter(value => typeof value === "string") : [];
  return json({ slugs: await importLocalPins(request, session, names, work => commitSignedIn(session, work)) });
});

export const PUT = operation(true, async (session, request, { params }: Item) => {
  const { slug } = await params;
  const { notFound } = await commitSignedIn(session, () => pinSiteForUser(request, session, slug));
  return notFound ? json({ error: "Site not found" }, 404) : json({ pinned: true, slug });
});
export const DELETE = operation(true, async (session, _request, { params }: Item) => {
  const { slug } = await params;
  await commitSignedIn(session, () => unpinSiteForUser(session.userId, slug));
  return json({ pinned: false, slug });
});
