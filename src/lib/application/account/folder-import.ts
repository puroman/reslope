import { parseFolders } from "@reslope/contracts/folders";
import { json } from "../../api-http";
import { commitSignedIn } from "../../authorized-commit";
import { importFolderState } from "../../filing-service";
import { operation, readableTo } from "./filing";

export const POST = operation(true, async (session, request) => {
  const imported = await importFolderState(session.userId, parseFolders(await request.text()),
    readableTo(request, session), work => commitSignedIn(session, work));
  return json({ ...imported.state, report: imported.report });
});
