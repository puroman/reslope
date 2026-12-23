import { config } from "@/lib/config";
import { answerLinkShared, slackConfigured, verifySlackSignature, type LinkSharedEvent } from "@/lib/slack-unfurl";

export async function POST(request: Request): Promise<Response> {
  if (!slackConfigured()) return new Response(null, { status: 404 });
  const body = await request.text();
  if (!verifySlackSignature(body, request.headers.get("x-slack-request-timestamp"), request.headers.get("x-slack-signature"))) {
    return new Response(null, { status: 401 });
  }
  let payload: { type?: string; challenge?: string; event?: LinkSharedEvent };
  try {
    payload = JSON.parse(body);
  } catch {
    return new Response(null, { status: 400 });
  }
  if (payload.type === "url_verification") console.info("[slack] url_verification answered");
  if (payload.type === "url_verification") return Response.json({ challenge: payload.challenge ?? "" });
  if (payload.type === "event_callback" && payload.event?.type === "link_shared" && !request.headers.get("x-slack-retry-num")) {
    void answerLinkShared(payload.event, config.publicUrl.replace(/\/+$/, ""));
  }
  return new Response(null, { status: 200 });
}
