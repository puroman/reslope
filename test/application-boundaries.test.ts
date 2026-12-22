import { readdirSync, readFileSync } from "node:fs";
import { isAbsolute, join, resolve, sep } from "node:path";
import ts from "typescript";
import { expect, it } from "vitest";

function sources(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const file = join(directory, entry.name);
    return entry.isDirectory() ? sources(file) : /\.(?:[cm]?ts|tsx|[cm]?js|jsx)$/.test(file) ? [file] : [];
  });
}

function inside(file: string, directory: string): boolean {
  return file === directory || file.startsWith(directory + sep);
}

function forbiddenImports(file: string, contents: string): string[] {
  const forbidden = new Set<string>();
  const source = ts.createSourceFile(file, contents, ts.ScriptTarget.Latest, true);
  const retrieval = inside(resolve(file), resolve("src/lib/retrieval"));
  const disallowedTargets = retrieval ? ["apps", "src/lib/application", "src/lib/mcp"] : ["apps"];

  function visit(node: ts.Node) {
    let specifier: ts.Node | undefined;
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) specifier = node.moduleSpecifier;
    else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) specifier = node.argument.literal;
    else if (ts.isExternalModuleReference(node)) specifier = node.expression;
    else if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
      ts.isIdentifier(node.expression) && node.expression.text === "require")) specifier = node.arguments[0];

    if (specifier && ts.isStringLiteralLike(specifier)) {
      const target = specifier.text.startsWith("@/") ? resolve("src", specifier.text.slice(2))
        : specifier.text.startsWith(".") || isAbsolute(specifier.text) ? resolve(file, "..", specifier.text) : "";
      if (disallowedTargets.some(directory => inside(target, resolve(directory)))) forbidden.add(specifier.text);
      if (retrieval && (
        /^(?:@modelcontextprotocol\/|(?:hono|react|react-dom)(?:\/|$))/.test(specifier.text) ||
        target.replace(/\.[cm]?[jt]s$/, "") === resolve("src/lib/api-http")
      )) forbidden.add(specifier.text);
      const metadataAdapter = file === "src/lib/db-postgres.ts" || file === "src/lib/db-sqlite.ts";
      const typeOnly = ts.isImportDeclaration(node) && node.importClause?.isTypeOnly;
      if ((file === "src/lib/metadata-model.ts" || metadataAdapter && !typeOnly) && target === resolve("src/lib/db")) forbidden.add(specifier.text);
      if (file === "src/lib/db.ts" && /\/(?:authorized-commit|publication-(?:service|fixtures|commit)|site-events)$/.test(specifier.text)) forbidden.add(specifier.text);
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  return [...forbidden].map(specifier => `${file}: ${specifier}`);
}

it("keeps library modules out of adapters and retrieval out of request handlers", () => {
  expect(sources("src/lib").flatMap(file => forbiddenImports(file, readFileSync(file, "utf8")))).toEqual([]);
});

it.each([
  ['import "@/lib/application/search"', "@/lib/application/search"],
  ['type Tool = import("../mcp/server").Tool', "../mcp/server"],
  ['export * from "../../../apps/api/src/http/publication-routes"', "../../../apps/api/src/http/publication-routes"],
  ['import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"', "@modelcontextprotocol/sdk/server/mcp.js"],
  ['import("hono")', "hono"],
  ['type Element = import("react").ReactElement', "react"],
  ['export * from "@/lib/api-http"', "@/lib/api-http"],
  ['export * from "../api-http.js"', "../api-http.js"],
])("guards retrieval against %s", (source, specifier) => {
  const file = "src/lib/retrieval/probe.ts";
  expect(forbiddenImports(file, source)).toEqual([`${file}: ${specifier}`]);
});
