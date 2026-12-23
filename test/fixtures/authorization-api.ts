import { POST, PATCH } from "@/lib/application/account/bindings";
import { rbacQuery } from "@/lib/db";

export async function grantMember(request: Request, context: { params: Promise<{ slug: string }> }) {
  const { slug } = await context.params;
  const { email, role = "editor" } = await request.json();
  const [artifact] = await rbacQuery("SELECT id FROM sites WHERE slug=$1", [slug]);
  const [person] = await rbacQuery("SELECT id FROM users WHERE email=$1", [email]);
  const resource = { type: "site", id: artifact.id }, subject = { type: "user", id: person.id };
  const [existing] = await rbacQuery(
    "SELECT id,revision FROM role_bindings WHERE resource_site_id=$1 AND subject_user_id=$2",
    [String(resource.id), String(subject.id)],
  );
  const roleId = role === "admin" ? "site-admin" : role;
  const send = (method: string, data: object) => new Request(request.url, {
    headers: request.headers, method, body: JSON.stringify(data),
  });
  if (!existing) return POST(send("POST", { resource, subject, roleId }));
  const change = { roleId, expectedRevision: Number(existing.revision) };
  return PATCH(send("PATCH", change), { params: Promise.resolve({ id: String(existing.id) }) });
}
