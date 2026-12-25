# Benchmarks

Reslope 0.2.0 moved from Node.js 24 to Bun 1.5. **The servers answer about twice as many requests per second, use about half the CPU time per request or less, and the API needs about 80% less memory.** The images are larger.

## Requests

| Request | Requests per second, Node.js → Bun | Median response | CPU time per request |
| --- | --- | --- | --- |
| Artifact details, API | 1,553 → 2,930 (2.1×) | 9.5 → 5 ms | 0.67 → 0.32 ms |
| Artifact page, API | 1,484 → 2,923 (1.9×) | 10 → 5 ms | 0.81 → 0.41 ms |
| Public list page, web | 480 → 1,151 (2.0×) | 29 → 13 ms | 1.33 → 0.44 ms |

These are medians of 12 rounds. The factor is the median of the 12 pairs. Bun was faster in every round, by 1.4 to 3.8 times, and no request failed.

## Memory, start and size

| | Node.js 24 | Bun 1.5 |
| --- | --- | --- |
| API memory, idle | 144 MB | 57 MB |
| API memory after load | 428 MB | 77 MB |
| Web memory, idle | 156 MB | 51 MB |
| Web memory after load | 249 MB | 75 MB |
| API container start | 626 ms (279–1,629) | 266 ms (236–529) |
| Web container start | 579 ms (327–990) | 187 ms (135–334) |
| API image | 171 MB | **191 MB, larger** |
| Web image | 118 MB | **152 MB, larger** |

Memory and start are medians of 7 rounds with fresh containers. The images grew because the Bun base image is larger.

## How we measured

- **Versions.** The last commit on Node.js ([e86106e](https://github.com/puroman/reslope/commit/e86106e)) and the first on Bun ([80ccd77](https://github.com/puroman/reslope/commit/80ccd77)), built from their own Dockerfile. Bun is the main difference. The same change also replaced the HTTP server and the PostgreSQL driver with the ones built into Bun.
- **Setup.** Docker on an Apple M4 Pro, 2 CPUs for each container, PostgreSQL 18 in memory, one small public artifact, rate limits off.
- **Requests.** Both versions ran side by side and took turns under load from ApacheBench with 16 connections: 1,500 requests to each API address and 500 to the web page in each round. The first round was a warm-up and does not count. CPU time comes from each container's cgroup.

The computer was also doing other work, so compare the two columns and don't read them as the limit of a server. Pages that mostly wait for a large database or a slow connection will gain less. Measure your own server with [the script for self-hosters](../SELFHOST.md#performance).

## Test results

The [checks on `main`](https://github.com/puroman/reslope/actions/runs/51307894949) at commit 95ee815, with no Node.js installed by the project:

| Suite | Passed | Failed |
| --- | --- | --- |
| Unit | 5,211 | 0 |
| PostgreSQL | 1,740 | 0 |
| CLI | 178 | 0 |
| Web server rendering | 27 | 0 |
| API transport | 23 | 0 |

The PostgreSQL suite repeats part of the unit suite on a real database, so the numbers overlap. Ten more tests, five in each of the first two suites, are marked as expected failures for known problems. Suites that need a browser or an outside service are skipped there. In the last full browser run, 153 tests passed and 1 failed. That test is [unreliable on Node.js too](https://github.com/puroman/reslope/issues/19).

The JavaScript linter reports the same findings as before and takes 0.5 seconds instead of 38 or more.
