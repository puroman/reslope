export async function POST() {
  return Response.json({ error: "Site claiming is disabled. Ask an administrator to assign ownership.", code: "claim_disabled" }, { status: 410 });
}
