import { errorResponse, json } from "@/lib/api-http";
import { editorPage, resolveEditorContext } from "@/lib/editor-page";

export async function GET(request: Request, { params }: { params: Promise<{ slug: string }> }): Promise<Response> {
  try {
    const { slug } = await params, query = new URL(request.url).searchParams;
    const context = await resolveEditorContext(request, slug, query.get("version"), query.get("pick"));
    return context ? json(await editorPage(context)) : json({ error: "Site not found" }, 404);
  } catch (error) {
    return errorResponse(error);
  }
}
