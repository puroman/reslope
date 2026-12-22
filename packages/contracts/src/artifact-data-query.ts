import { validateQuery, type DataQueryOperator, type JsonObject, type JsonValue } from "./artifact-data";

type SortValue = { rank: number; value: number | string };
type Predicate = { field: string; op: DataQueryOperator; values: SortValue[] };
type PreparedQuery = {
  limit: number;
  cursor?: string;
  where: Predicate[];
  order?: { field: string; direction: "asc" | "desc" };
};

export type SortRow = { id: string; sort: SortValue | undefined };

export function createDataQueryTools(validate: typeof validateQuery) {
  function prepareQuery(input: unknown, action: "list" | "query"): PreparedQuery {
    const { where, ...options } = validate(input, action);
    return {
      ...options,
      where: where.map(({ field, op, value }) => {
        const operands = op === "in" || op === "not-in" ? value as JsonValue[] : [value];
        return { field, op, values: operands.map(sortValue) };
      }),
    };
  }

  function canonicalJson(value: JsonValue): string {
    if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
    if (value !== null && typeof value === "object") {
      return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(",")}}`;
    }
    return JSON.stringify(value);
  }

  function sortValue(value: JsonValue): SortValue {
    if (value === null) return { rank: 0, value: 0 };
    if (typeof value === "boolean") return { rank: 1, value: Number(value) };
    if (typeof value === "number") return { rank: 2, value };
    if (typeof value === "string") return { rank: 3, value };
    return { rank: Array.isArray(value) ? 4 : 5, value: canonicalJson(value) };
  }

  function compare<T extends number | string>(left: T, right: T): number {
    if (left < right) return -1;
    if (left > right) return 1;
    return 0;
  }

  function getSortValue(body: JsonObject, field: string): SortValue | undefined {
    return Object.hasOwn(body, field) ? sortValue(body[field]) : undefined;
  }

  function compareRows(left: SortRow, right: SortRow, direction: "asc" | "desc"): number {
    if (left.sort && right.sort) {
      const order = compare(left.sort.rank, right.sort.rank) || compare(left.sort.value, right.sort.value);
      if (order) return direction === "asc" ? order : -order;
    } else if (left.sort || right.sort) {
      return left.sort ? -1 : 1;
    }
    return compare(left.id, right.id);
  }

  function sameValue(left: SortValue, right: SortValue): boolean {
    return left.rank === right.rank && left.value === right.value;
  }

  function matches(body: JsonObject, predicates: readonly Predicate[]): boolean {
    return predicates.every(({ field, op, values }) => {
      if (!Object.hasOwn(body, field)) return false;
      const value = body[field];
      const [operand] = values;
      if (op === "array-contains") {
        return Array.isArray(value) && value.some((item) => sameValue(sortValue(item), operand));
      }

      const key = sortValue(value);
      switch (op) {
        case "==": return sameValue(key, operand);
        case "!=": return !sameValue(key, operand);
        case "in": return values.some((member) => sameValue(key, member));
        case "not-in": return values.every((member) => !sameValue(key, member));
        default: {
          if (key.rank !== operand.rank) return false;
          const order = compare(key.value, operand.value);
          switch (op) {
            case "<": return order < 0;
            case "<=": return order <= 0;
            case ">": return order > 0;
            case ">=": return order >= 0;
          }
        }
      }
    });
  }

  function isObject(value: JsonValue | undefined): value is JsonObject {
    return value != null && typeof value === "object" && !Array.isArray(value);
  }

  function mergeDocument(base: JsonObject, patch: JsonObject): JsonObject {
    const result: JsonObject = Object.assign(Object.create(null), base);
    for (const [key, value] of Object.entries(patch)) {
      if (isObject(value)) {
        if (Object.hasOwn(value, "__delete__") && value.__delete__ === true && Object.keys(value).length === 1) {
          delete result[key];
        } else {
          const current = result[key];
          result[key] = mergeDocument(isObject(current) ? current : {}, value);
        }
      } else {
        result[key] = value;
      }
    }
    return result;
  }

  return { compareRows, getSortValue, matches, prepareQuery, mergeDocument };
}

export const { compareRows, getSortValue, matches, prepareQuery, mergeDocument } = createDataQueryTools(validateQuery);
