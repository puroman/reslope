import { afterEach, expect, it, vi } from "vitest";
import { agentsSnippet, cursorRule } from "@/lib/agent-bundle";
import { getAgentGuide, serverInstructions } from "@/lib/agent-guide";
import { getSkillForBase, getSkillVersion } from "@/lib/publish-skill";
import { standaloneErrorPage } from "@/lib/standalone-page";
import { workflowText, WORKFLOWS } from "@/lib/mcp/prompts";
import { composeCardImage } from "@/lib/share-card-image";
import { answerLinkShared } from "@/lib/slack-unfurl";

const base = "https://artifacts.example.org";
afterEach(() => { vi.unstubAllEnvs(); });

it("serves each instance's name across agent surfaces and invalidates installed copies on rename", () => {
  vi.stubEnv("RESLOPE_INSTANCE_DISPLAY_NAME", "");
  const version = getSkillVersion();
  vi.stubEnv("RESLOPE_INSTANCE_DISPLAY_NAME", "  Sample Library  ");
  for (const text of [getAgentGuide(base), getSkillForBase(base), agentsSnippet(base), cursorRule(base),
    serverInstructions(base), WORKFLOWS.publish.title, workflowText("publish", { what: "report" })]) {
    expect(text).toContain("Sample Library");
    expect(text).not.toMatch(/Reslope|work\.example/);
  }
  expect(getSkillVersion()).not.toBe(version);
  vi.stubEnv("RESLOPE_INSTANCE_DISPLAY_NAME", "  ");
  expect(getSkillVersion()).toBe(version);
});

it("keeps a name literal in error pages, Markdown and Slack", async () => {
  vi.stubEnv("RESLOPE_INSTANCE_DISPLAY_NAME", "A&B <team>");
  const html = standaloneErrorPage({ title: "Error", heading: "Error", message: "", actions: [] });
  expect(html).toContain("<title>Error — A&amp;B &lt;team&gt;</title>");
  expect(getSkillForBase(base)).not.toContain("<team>");
  expect(agentsSnippet(base)).not.toContain("<team>");
  const send = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ ok: true }));
  const share = () => answerLinkShared({ type: "link_shared", channel: "C123", message_ts: "1.2", is_bot_user_member: true,
    links: [{ url: "https://claude.ai/public/artifacts/example" }] }, base, send);
  await share();
  expect(send).not.toHaveBeenCalled();
  vi.stubEnv("RESLOPE_SLACK_REMINDERS", "on");
  await share();
  expect(JSON.parse(String(send.mock.calls[0][1]?.body)).text).toContain("A&amp;B &lt;team&gt;");
});

it("does not reuse another deployment's badge in generated cards", async () => {
  vi.stubEnv("RESLOPE_INSTANCE_DISPLAY_NAME", "Sample Library");
  const first = await composeCardImage();
  vi.stubEnv("RESLOPE_INSTANCE_DISPLAY_NAME", "");
  expect(first.equals(await composeCardImage())).toBe(false);
});
