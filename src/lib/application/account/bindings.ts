import { errorResponse } from "@/lib/api-http";
import { listBindings, mutateBinding, resourceFromRequest } from "@/lib/authorization";

function binding<Args extends unknown[]>(run: (request: Request, ...args: Args) => Promise<unknown>) {
  return async (request: Request, ...args: Args) => {
    try {
      return Response.json(await run(request, ...args), { headers: { "cache-control": "private, no-store" } });
    } catch (error) { return errorResponse(error); }
  };
}

type Target = { params: Promise<{ id: string }> };
const edit = (remove: boolean) => binding(async (request, { params }: Target) =>
  mutateBinding(request, await request.json(), (await params).id, remove));

export const GET = binding(request => listBindings(request, resourceFromRequest(request)));
export const POST = binding(async request => mutateBinding(request, await request.json()));
export const PATCH = edit(false);
export const DELETE = edit(true);
