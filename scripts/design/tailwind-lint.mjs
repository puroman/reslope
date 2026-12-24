import tailwind from "eslint-plugin-better-tailwindcss";

/* Classes without a Tailwind meaning that components carry on purpose, because a stylesheet, a script or a test
   selects them. Add an area here for a new kind of hook. Never add a word that starts a Tailwind class, such as
   `place` or `overflow`: its typos would pass. Name those hooks in full in the second list. */
const hookAreas = [
  "account", "activity", "admin", "agent", "app", "artifact", "as", "authorization", "avatar", "brand", "bulk",
  "claim", "command", "comment", "comparison", "connection", "copy", "device", "discussion", "ds", "editor", "fork",
  "fs", "guide", "header", "home", "indicator", "is", "job", "lib", "love", "more", "notifications?", "official",
  "package", "page", "peek", "pfp", "presentation", "progressive", "publish", "quick", "reader", "scope", "session",
  "share", "sharing", "shell", "site", "skip", "tenant", "theme", "thread", "token", "unified", "upload", "ve", "ver",
  "version", "viewer", "visual", "vp",
];
const hookNames = [
  "auth-(?:menu|slot)", "container", "data-freshness-label", "inline-upload-feedback", "overflow-menu(?:-scrim)?",
  "place-(?:card|return)", "prose", "second", "show", "spin", "tag-(?:add-input|panel|trigger)", "toast",
  // The edges of the comment panel that can be dragged.
  "[nesw]|[ns][ew]",
];
const hooks = [`^(?:${hookAreas.join("|")})(?:-[a-z]+)*$`, `^(?:${hookNames.join("|")})$`];

/* A constant can hold classes or any other text. Classes give themselves away by a token such as
   `gap-2`, `w-[10px]`, `p-(--x)`, `[&>svg]:` or `text-foreground`. */
const classToken = /(?:^|[\s"'`:!])-?(?:[a-z]+(?:-[a-z]+)*-(?:\d+(?:\.\d+)?(?:\/\S+)?!?(?=[\s"'`]|$)|\[|\()|\[&|(?:bg|border|flex|font|grid|items|justify|text)-[a-z]+(?=[\s"'`]|$))/;
const holdsText = new Set(["Literal", "TemplateLiteral", "ArrayExpression", "ObjectExpression", "ConditionalExpression",
  "LogicalExpression", "BinaryExpression", "TSAsExpression", "TSSatisfiesExpression"]);

const rules = Object.fromEntries(["no-unknown-classes", "no-conflicting-classes", "no-duplicate-classes"].map(name => {
  const rule = tailwind.rules[name];
  return [name, { ...rule, create(context) {
    const { VariableDeclarator: checkConstant, ...listeners } = rule.create(context);
    return { ...listeners, VariableDeclarator(node) {
      const text = holdsText.has(node.init?.type) ? context.sourceCode.getText(node.init) : "";
      // The attributes of an element in a constant are checked where they stand.
      if (classToken.test(text) && !/<[a-z]/i.test(text)) checkConstant(node);
    } };
  } }];
}));

const strings = { type: "strings" };
const values = { type: "objectValues" };
const classNameValues = { type: "objectValues", path: "[cC]lassName$" };

/** Checks class strings in attributes, constants, `cn()` and `cva()` against the Tailwind theme in `entryPoint`.
    The plugin does not read props spread from an object, or anything left of `??`, `||` and `&&`. */
export function tailwindEslint(files, entryPoint = "apps/web/src/tailwind.css") {
  return {
    files,
    plugins: { tailwind: { meta: { name: "tailwind" }, rules } },
    settings: {
      "better-tailwindcss": {
        entryPoint,
        selectors: { extends: [
          // The plugin needs both: the first reads a="…", the second a={…}.
          { kind: "attribute", name: ".*ClassName" },
          { kind: "attribute", name: ".*ClassName", match: [strings] },
          { kind: "attribute", name: ".*", match: [classNameValues] },
          { kind: "callee", name: "^cloneElement$", match: [classNameValues] },
          { kind: "variable", name: ".*", match: [strings, values] },
        ] },
      },
    },
    rules: {
      "tailwind/no-unknown-classes": ["error", { ignore: hooks }],
      "tailwind/no-conflicting-classes": "error",
      "tailwind/no-duplicate-classes": "error",
    },
  };
}
