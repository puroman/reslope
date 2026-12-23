export const MAX_DATA_PATH_SEGMENTS = 16;
export const MAX_DATA_SEGMENT_BYTES = 200;
export const MAX_DATA_PATH_BYTES = 1000;
export const MAX_DOCUMENT_BYTES = 256 * 1024;
export const MAX_DOCUMENT_DEPTH = 32;
export const DATA_BATCH_MAX_BYTES = 1024 * 1024;
export const DATA_BATCH_MAX_WRITES = 50;
export const DATA_RECEIPT_WINDOW_MS = 24 * 60 * 60 * 1_000;

export type JsonValue = null | boolean | number | string | JsonValue[] | JsonObject;
export type JsonObject = { [key: string]: JsonValue };

export const dataValidationLimits = {
  maxPathSegments: MAX_DATA_PATH_SEGMENTS,
  maxSegmentBytes: MAX_DATA_SEGMENT_BYTES,
  maxPathBytes: MAX_DATA_PATH_BYTES,
  maxDocumentBytes: MAX_DOCUMENT_BYTES,
  maxDocumentDepth: MAX_DOCUMENT_DEPTH,
  defaultQueryLimit: 100,
  maxQueryLimit: 1000,
  maxPredicates: 10,
  maxMembers: 30,
  operators: ["==", "!=", "<", "<=", ">", ">=", "in", "not-in", "array-contains"],
} as const;

type ParsedPath = {
  readonly path: string;
  readonly segments: readonly string[];
};

type ParsedDocumentPath = ParsedPath & {
  readonly collection: string;
  readonly id: string;
};

export type DataQueryOperator = typeof dataValidationLimits.operators[number];

export type DocumentPredicate = { field: string; op: DataQueryOperator; value: unknown };
export type DocumentList = { limit?: number; cursor?: string };
export type DocumentQuery = DocumentList & {
  where?: readonly DocumentPredicate[];
  order_by?: { field: string; direction?: "asc" | "desc" };
};

/** Keep this factory self-contained. The preview serializes it into the sandbox bootstrap. */
export function createDataValidators(limits: typeof dataValidationLimits) {
  const INVALID_SEGMENT_CHARACTER = /[^A-Za-z0-9_.~:@+-]/;
  const encoder = new TextEncoder();

  function parsePath(input: unknown, kind: "document" | "collection"): ParsedPath {
    if (typeof input !== "string" || input.length === 0) {
      throw new TypeError("Data path must be a non-empty string.");
    }
    if (input.length > limits.maxPathBytes) {
      throw new TypeError(`Data path exceeds ${limits.maxPathBytes} bytes.`);
    }
    const segments = input.split("/");
    if (segments.length > limits.maxPathSegments) {
      throw new TypeError(`Data path has more than ${limits.maxPathSegments} segments.`);
    }
    for (const segment of segments) {
      if (segment === "" || segment === "." || segment === ".." || INVALID_SEGMENT_CHARACTER.test(segment)) {
        throw new TypeError("Data path contains an invalid segment.");
      }
      if (segment.length > limits.maxSegmentBytes) {
        throw new TypeError(`Data path segment exceeds ${limits.maxSegmentBytes} bytes.`);
      }
    }
    const isDocument = segments.length % 2 === 0;
    if (isDocument !== (kind === "document")) {
      const expected = kind === "document" ? "even" : "odd";
      throw new TypeError(`A ${kind} path requires an ${expected} number of segments.`);
    }
    return { path: input, segments };
  }

  function parseCollectionPath(input: unknown): ParsedPath {
    return parsePath(input, "collection");
  }

  function parseDocumentPath(input: unknown): ParsedDocumentPath {
    const { path, segments } = parsePath(input, "document");
    const separator = path.lastIndexOf("/");
    return { path, segments, collection: path.slice(0, separator), id: path.slice(separator + 1) };
  }

  function isPlainObject(value: unknown): value is object {
    if (value === null || typeof value !== "object") return false;
    const prototype = Object.getPrototypeOf(value);
    return prototype === Object.prototype || prototype === null;
  }

  function readDataProperty(object: object, key: string, requireEnumerable: boolean): unknown {
    const property = Object.getOwnPropertyDescriptor(object, key);
    if (!property || !Object.hasOwn(property, "value") || (requireEnumerable && !property.enumerable)) {
      throw new TypeError("Document body must contain only JSON data properties.");
    }
    return property.value;
  }

  function documentTooLarge(): RangeError {
    return new RangeError(`Document body exceeds ${limits.maxDocumentBytes} UTF-8 bytes.`);
  }

  function validateDocumentBody(input: unknown): { json: string; byteLength: number } {
    if (!isPlainObject(input) || Array.isArray(input)) {
      throw new TypeError("Document body must be a plain JSON object.");
    }

    const chunks: string[] = [];
    let length = 0;
    const ancestors = new Set<object>();

    function append(chunk: string): void {
      length += chunk.length;
      if (length > limits.maxDocumentBytes) throw documentTooLarge();
      chunks.push(chunk);
    }

    function appendString(value: string): void {
      if (value.length + length > limits.maxDocumentBytes) throw documentTooLarge();
      append(JSON.stringify(value));
    }

    function writeValue(value: unknown, depth: number): void {
      if (typeof value === "string") {
        appendString(value);
        return;
      }
      if (value === null || typeof value === "boolean" || (typeof value === "number" && Number.isFinite(value))) {
        append(JSON.stringify(value));
        return;
      }
      const isArray = Array.isArray(value);
      if (!isArray && !isPlainObject(value)) {
        throw new TypeError("Document body contains a non-JSON value.");
      }
      if (depth > limits.maxDocumentDepth) {
        throw new TypeError(`Document body exceeds ${limits.maxDocumentDepth} levels.`);
      }
      if (ancestors.has(value)) {
        throw new TypeError("Document body contains a cycle.");
      }
      ancestors.add(value);

      const keys = Reflect.ownKeys(value);
      if (isArray) {
        if (keys.length !== value.length + 1) {
          throw new TypeError("Document body arrays must be dense arrays of JSON values.");
        }
        append("[");
        for (let index = 0; index < value.length; index++) {
          if (index > 0) append(",");
          writeValue(readDataProperty(value, String(index), false), depth + 1);
        }
        append("]");
      } else {
        append("{");
        for (const [index, key] of keys.entries()) {
          if (typeof key !== "string") {
            throw new TypeError("Document body keys must be strings.");
          }
          if (index > 0) append(",");
          appendString(key);
          append(":");
          writeValue(readDataProperty(value, key, true), depth + 1);
        }
        append("}");
      }
      ancestors.delete(value);
    }

    writeValue(input, 1);
    const json = chunks.join("");
    const byteLength = encoder.encode(json).byteLength;
    if (byteLength > limits.maxDocumentBytes) throw documentTooLarge();
    return { json, byteLength };
  }

  function fields(input: unknown, allowed: readonly string[]): Record<string, unknown> {
    if (input === null || typeof input !== "object") throw new TypeError("Query options must be an object.");
    const prototype = Object.getPrototypeOf(input);
    if (prototype !== null && prototype !== Object.prototype) throw new TypeError("Query options must be a plain object.");

    const result: Record<string, unknown> = Object.create(null);
    for (const key of Reflect.ownKeys(input)) {
      const property = Object.getOwnPropertyDescriptor(input, key);
      if (typeof key !== "string" || !allowed.includes(key) || !property?.enumerable || !Object.hasOwn(property, "value")) {
        throw new TypeError("Unexpected query field.");
      }
      result[key] = property.value;
    }
    return result;
  }

  function arrayItems(input: unknown, max: number, name: string): unknown[] {
    if (!Array.isArray(input) || input.length > max) {
      throw new TypeError(`${name} must be an array of at most ${max} items.`);
    }
    if (Reflect.ownKeys(input).length !== input.length + 1) throw new TypeError(`${name} must be a dense array.`);
    return Array.from({ length: input.length }, (_, index) => {
      const property = Object.getOwnPropertyDescriptor(input, index);
      if (!property || !Object.hasOwn(property, "value")) throw new TypeError(`${name} must be a dense array.`);
      return property.value;
    });
  }

  function fieldName(input: unknown): string {
    if (typeof input !== "string" || input.length > limits.maxDocumentBytes ||
        encoder.encode(input).byteLength > limits.maxDocumentBytes) {
      throw new TypeError("Query field must be a top-level JSON key within the document size limit.");
    }
    return input;
  }

  function isOperator(input: unknown): input is DataQueryOperator {
    return limits.operators.some((operator) => operator === input);
  }

  function validatePredicate(input: unknown) {
    const { field, op, value } = fields(input, ["field", "op", "value"]);
    if (!isOperator(op)) throw new TypeError("Unknown query operator.");
    const membership = op === "in" || op === "not-in";
    const values = membership ? arrayItems(value, limits.maxMembers, "Membership list") : [value];
    const { json } = validateDocumentBody(Object.fromEntries(values.entries()));
    const operands = Object.values(JSON.parse(json) as JsonObject);
    return { field: fieldName(field), op, value: membership ? operands : operands[0] };
  }

  function validateQuery(input: unknown, action: "list" | "query") {
    const { where, order_by, limit = limits.defaultQueryLimit, cursor } = fields(input,
      action === "query" ? ["where", "order_by", "limit", "cursor"] : ["limit", "cursor"]);
    if (typeof limit !== "number" || !Number.isInteger(limit) || limit < 1 || limit > limits.maxQueryLimit) {
      throw new TypeError(`Query limit must be an integer from 1 to ${limits.maxQueryLimit}.`);
    }
    if (cursor !== undefined && typeof cursor !== "string") throw new TypeError("Invalid document cursor.");

    let order: { field: string; direction: "asc" | "desc" } | undefined;
    if (order_by !== undefined) {
      const { field, direction = "asc" } = fields(order_by, ["field", "direction"]);
      if (direction !== "asc" && direction !== "desc") throw new TypeError("Query order must be asc or desc.");
      order = { field: fieldName(field), direction };
    }
    const predicates = where === undefined ? [] : arrayItems(where, limits.maxPredicates, "where").map(validatePredicate);
    return { limit, cursor, where: predicates, order };
  }

  return { parseCollectionPath, parseDocumentPath, validateDocumentBody, validateQuery };
}

export const { parseCollectionPath, parseDocumentPath, validateDocumentBody, validateQuery } =
  createDataValidators(dataValidationLimits);
