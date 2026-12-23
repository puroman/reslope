import { agentDocumentResponse } from "@/lib/agent-documents";

export const guideResponse = async (request: Request) => agentDocumentResponse("guide", request);
export const skillResponse = async (request: Request) => agentDocumentResponse("skill", request);
