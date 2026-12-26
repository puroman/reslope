type Schema = {
  $ref?: string; type?: string | string[]; enum?: unknown[]; const?: unknown;
  anyOf?: Schema[]; oneOf?: Schema[]; allOf?: Schema[];
  required?: string[]; properties?: Record<string, Schema>; additionalProperties?: boolean | Schema; items?: Schema;
};

const is = (type: string, value: unknown) => type === "null" ? value === null
  : type === "array" ? Array.isArray(value)
  : type === "integer" ? Number.isInteger(value)
  : type === "object" ? typeof value === "object" && value !== null && !Array.isArray(value)
  : typeof value === type;

/**
 * Where an answer differs from its schema. Stricter than OpenAPI in one way: a field without a description is a
 * problem, although the schemas stay open so that answers may gain fields. It covers the keywords our answers use.
 */
export function schemaProblems(document: unknown, schema: Schema, value: unknown, at = "answer"): string[] {
  if (schema.$ref) {
    const target = schema.$ref.slice(2).split("/").reduce((node, key) => (node as Record<string, unknown>)?.[key], document);
    if (!target) return [`${at}: unknown ${schema.$ref}`];
    return schemaProblems(document, target as Schema, value, at);
  }
  const check = (part: Schema, item = value, path = at) => schemaProblems(document, part, item, path);
  const branches = schema.anyOf ?? schema.oneOf;
  if (branches) {
    const results = branches.map(branch => check(branch));
    return results.some(problems => !problems.length) ? [] : results.flat();
  }
  if (schema.allOf) return schema.allOf.flatMap(part => check(part));
  if (schema.const !== undefined && value !== schema.const) return [`${at}: not ${JSON.stringify(schema.const)}`];
  if (schema.enum && !schema.enum.includes(value)) return [`${at}: ${JSON.stringify(value)} is not one of the values`];
  const types = [schema.type ?? []].flat();
  if (types.length && !types.some(type => is(type, value))) return [`${at}: not ${types.join(" or ")}`];
  if (!schema.enum && schema.const === undefined && !types.length) return [`${at}: the schema says nothing`];
  if (Array.isArray(value)) {
    return schema.items ? value.flatMap((item, index) => check(schema.items!, item, `${at}[${index}]`)) : [`${at}: items are not described`];
  }
  if (!is("object", value)) return [];
  const fields = value as Record<string, unknown>, { additionalProperties: rest } = schema;
  return [
    ...(schema.required ?? []).filter(name => !(name in fields)).map(name => `${at}.${name}: missing`),
    ...Object.entries(fields).flatMap(([name, item]) => {
      const described = schema.properties?.[name] ?? (typeof rest === "object" ? rest : undefined);
      if (described) return check(described, item, `${at}.${name}`);
      // An object that is declared to hold anything, such as stored arguments of a tool.
      return rest === true ? [] : [`${at}.${name}: not described`];
    }),
  ];
}
