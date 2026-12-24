import { writeFileSync } from "node:fs";
import { GET as search } from "@/lib/application/find";
import { flushAfterResponseForTests } from "@/lib/deferred-work";
import { expect, it } from "vitest";
import { closeDbForTests, rbacQuery } from "@/lib/db";
import { CONTENT_EXTRACTOR_VERSION } from "@/lib/db-content-index";
import { contentCandidates } from "@/lib/db-content-search";
import { queryTokens } from "@/lib/retrieval/tokens";

it.runIf(Boolean(process.env.RESLOPE_DATABASE_URL && process.env.CONTENT_SEARCH_BENCHMARK))(
  "measures ranked candidate queries across 2,000 artifacts with 50 files each", async () => {
    const prefix = "content-search-benchmark-";
    try {
      await rbacQuery(`INSERT INTO sites(id,slug,title,kind,visibility,created_at,updated_at,current_version_id)
        SELECT $1||i, $1||i, 'Search fixture', 'folder', 'public', 1, i, $1||'version-'||i
        FROM generate_series(1,2000) i`, [prefix]);
      await rbacQuery(`INSERT INTO versions(id,site_id,entry,file_count,byte_size,source,created_at)
        SELECT current_version_id,id,'index.html',50,12800,'upload',1 FROM sites WHERE id LIKE $1`, [prefix + "%"]);
      await rbacQuery(`INSERT INTO site_index(site_id,version_id,extractor_version,indexed_at,text_limit,artifact_limit)
        SELECT id,current_version_id,$2,1,2000000,8000000 FROM sites WHERE id LIKE $1`, [prefix + "%", CONTENT_EXTRACTOR_VERSION]);
      await rbacQuery(`INSERT INTO texts(hash,extractor_version,chars,truncated,body,tokens)
        SELECT encode(sha256(convert_to($1||i,'UTF8')),'hex'),1,length(body),0,body,array_to_tsvector(string_to_array(
          'common file' || i || CASE WHEN i%50=0 THEN ' selective' ELSE '' END ||
          CASE WHEN i%500=0 THEN ' rare' ELSE '' END || ' synthetic sentence for sizing', ' '))
        FROM generate_series(1,100000) i
        CROSS JOIN LATERAL (SELECT 'common file' || i || CASE WHEN i%50=0 THEN ' selective' ELSE '' END ||
          CASE WHEN i%500=0 THEN ' rare' ELSE '' END || repeat(' Synthetic sentence for sizing.', 8) AS body) b`, [prefix]);
      await rbacQuery(`INSERT INTO site_files(site_id,kind,path,hash,digest,bytes,chars,gate)
        SELECT $1||((i-1)/50+1), 'file', 'part-'||i||'.txt', t.hash, t.hash, t.chars, t.chars, 'text'
        FROM generate_series(1,100000) i JOIN texts t ON t.hash=encode(sha256(convert_to($1||i,'UTF8')),'hex')`, [prefix]);
      await rbacQuery("VACUUM ANALYZE texts, site_files, site_index, sites");
      const cases = ["selective rare", "common selective"];
      const timings = cases.map(() => [] as number[]);
      const httpTimings = cases.map(() => [] as number[]);
      for (let sample = 0; sample < 8; sample++) {
        for (const [i, query] of cases.entries()) {
          const start = performance.now();
          const hits = await contentCandidates(rbacQuery, undefined, queryTokens(query), 60, {}, true, true);
          const elapsed = performance.now() - start;
          expect(hits).toHaveLength(60);
          expect(hits[0].terms).toHaveLength(2);
          expect(hits[0].files[0].path).toMatch(/^part-\d+\.txt$/);
          if (sample > 0) timings[i].push(elapsed);
          const httpStart = performance.now();
          const response = await search(new Request("https://bench.example.test/api/v1/search?limit=20&q=" + encodeURIComponent(query)));
          const answer = await response.json();
          const duration = performance.now() - httpStart;
          expect(response.status).toBe(200);
          expect(answer.results[0].matched).toBe("all");
          expect(answer.results[0].matches[0].snippet).toContain("selective");
          if (sample > 0) httpTimings[i].push(duration);
          await flushAfterResponseForTests();
        }
      }
      const plans: unknown[] = [];
      if (process.env.CONTENT_SEARCH_EXPLAIN) {
        for (const query of cases) {
          await contentCandidates(async (sql, params) => {
            const rows = await rbacQuery("EXPLAIN (ANALYZE, BUFFERS) " + sql, params);
            plans.push(rows.map(row => row["QUERY PLAN"]).join("\n"));
            return [];
          }, undefined, queryTokens(query), 60, {}, true, true);
        }
      }
      const output = process.env.CONTENT_SEARCH_BENCHMARK_OUTPUT;
      if (output) writeFileSync(output, JSON.stringify({ cases, timings, httpTimings, plans }, null, 2));
      for (const [i, query] of cases.entries()) {
        const samples = timings[i].sort((a, b) => a - b);
        console.log(`[content-search] ${query}: ${samples.map(ms => ms.toFixed(1)).join(", ")} ms`);
        expect(samples[3]).toBeLessThan(150);
      }
    } finally {
      await rbacQuery("DELETE FROM sites WHERE id LIKE $1", [prefix + "%"]);
      await rbacQuery(`DELETE FROM texts WHERE hash IN (
        SELECT encode(sha256(convert_to($1||i,'UTF8')),'hex') FROM generate_series(1,100000) i)`, [prefix]);
      await closeDbForTests();
    }
  },
);
