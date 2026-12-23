export const googleDocsHost = "docs.googleapis.com";

type Content = {
  paragraph?: { elements?: { textRun?: { content?: string } }[] };
  table?: { tableRows?: { tableCells?: { content?: Content[] }[] }[] };
  tableOfContents?: { content?: Content[] };
};
type Tab = { documentTab?: { body?: { content?: Content[] } }; childTabs?: Tab[] };

export function googleDocument(answer: unknown, documentId: string) {
  const doc = answer as { documentId?: unknown; title?: unknown; tabs?: Tab[] } | null;
  if (doc?.documentId !== documentId || typeof doc.title !== "string" || !doc.tabs?.length) {
    throw new Error("Invalid Google Docs response");
  }
  const text: string[] = [];
  function readContent(content: Content[] = []) {
    for (const element of content) {
      for (const part of element.paragraph?.elements ?? []) {
        if (typeof part.textRun?.content === "string") text.push(part.textRun.content);
      }
      for (const row of element.table?.tableRows ?? []) {
        for (const cell of row.tableCells ?? []) readContent(cell.content);
      }
      if (element.tableOfContents) readContent(element.tableOfContents.content);
    }
  }
  function readTabs(tabs: Tab[] = []) {
    for (const tab of tabs) {
      readContent(tab.documentTab?.body?.content);
      readTabs(tab.childTabs);
    }
  }
  readTabs(doc.tabs);
  return { documentId, title: doc.title, text: text.join("") };
}
