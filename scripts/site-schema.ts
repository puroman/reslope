// Writes the published JSON Schema of reslope.site.json from the schema that the server uses. Run it with `bun scripts/site-schema.ts`.
import { writeFileSync } from "node:fs";
import { jsonSchema } from "@reslope/sites";

writeFileSync(new URL("../packages/sites/schemas/reslope.site.v1.json", import.meta.url), JSON.stringify(jsonSchema(), null, 2) + "\n");
