import { parseFolders } from "@reslope/contracts/folders";
import { json } from "../../api-http";
import { importFolderState } from "../../filing-service";
import { operation } from "./filing";

export const POST = operation(true, async ({ userId }, request) => {
  const imported = await importFolderState(userId, parseFolders(await request.text()));
  return json({ ...imported.state, report: imported.report });
});
