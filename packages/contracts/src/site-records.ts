// What the web process may ask the API about published records.
import { z } from "zod";

const name = z.string().max(64);
export const recordQuery = z.strictObject({
  collection: name, locale: name.optional(), slug: z.string().max(200).optional(), filter: z.strictObject({ field: name, op: z.enum(["eq", "array-contains"]), value: z.union([z.string().max(1000), z.number(), z.boolean()]) }).optional(),
  orderBy: z.tuple([name, z.enum(["asc", "desc"])]).optional(), limit: z.number().int().min(1).max(5000), offset: z.number().int().min(0).max(10_000_000), fields: z.array(name).max(200).optional(),
});
