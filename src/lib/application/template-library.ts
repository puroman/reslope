import { errorResponse, privateJson, readBodyWithinUploadLimit } from "@/lib/api-http";
import { assertPresentedBearerAlive } from "@/lib/auth";
import { checkRateLimit } from "@/lib/ratelimit";
import { assertMutationOrigin } from "@/lib/request-auth";
import { resolveSession } from "@/lib/session";
import { manage, save, use } from "@/lib/template-actions";
import { access, accessTemplate, inspect, list, source, type Access } from "@/lib/template-catalog";
import { saveInput, searchInput, updateInput, useInput } from "@/lib/template-library";

type Context = { params: Promise<{ slug: string }> };
function endpoint(run: (actor: Access, id: string) => Promise<unknown>) {
  return async (request: Request, context?: Context) => {
    try {
      checkRateLimit(request);
      const session = await resolveSession(request);
      await assertPresentedBearerAlive(request, session);
      if (request.method !== "GET") await assertMutationOrigin(request);
      const id = context ? (await context.params).slug : "";
      const actor = run === inspect ? accessTemplate(request, session, id) : access(request, session, run === source ? id : undefined);
      return privateJson(await run(await actor, id));
    } catch (error) {
      const response = errorResponse(error);
      response.headers.set("cache-control", "private, no-store");
      return response;
    }
  };
}

const body = async ({ request }: Access) => (await readBodyWithinUploadLimit(request, 32 * 1024)).json();
export const search = endpoint(actor => list(actor, searchInput.parse(Object.fromEntries(new URL(actor.request.url).searchParams))));
export const review = endpoint(source);
export const get = endpoint(inspect);
export const create = endpoint(async actor => save(actor, saveInput.parse(await body(actor))));
export const copy = endpoint(async (actor, id) => use(actor, id, useInput.parse(await body(actor))));
export const update = endpoint(async (actor, id) => manage(actor, id, updateInput.parse(await body(actor))));
export const remove = endpoint((actor, id) => manage(actor, id, undefined, new URL(actor.request.url).searchParams.get("scope")));
