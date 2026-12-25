import { json } from "@/lib/api-http";
import { rbacQuery } from "@/lib/db";
import { operationErrorResponse, operationOwner, operationUpload, publicationId, readableOperationResult } from "@/lib/publish-operation";
import { findOperation } from "@/lib/publishing/operations";

export async function GET(request: Request, context: { params: Promise<{ key: string }> }): Promise<Response> {
  try {
    const owner = await operationOwner(request);
    const operation = await findOperation(rbacQuery, { id: await publicationId(owner, (await context.params).key), owner }, Date.now);
    if (!operation) return json({ error: "Operation not found", code: "operation_not_found" }, 404);
    const { state: status, expiresAt } = operation;
    if (status === "expired") {
      return json({ error: "The seven-day recovery window has expired; inspect the artifact before starting a new operation with a new key", status, code: "operation_expired" }, 410);
    }
    if (status !== "completed") {
      const upload = status === "running" ? await operationUpload(rbacQuery, owner, operation) : undefined;
      return json({ status, expiresAt, upload });
    }
    return json({ status, expiresAt, result: await readableOperationResult(request, operation.result), httpStatus: operation.status });
  } catch (error) {
    return operationErrorResponse(error);
  }
}
