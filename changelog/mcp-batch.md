### Fixed

- **A `/mcp` request with more messages than the limit allows says so.** More than 20 tool calls in one request (`RESLOPE_RATE_LIMIT_BURST`) were refused with 429, however long the client waited. Now the answer is 400 with the code `batch_too_large` and names the number that is allowed. ([#533](https://github.com/puroman/reslope/issues/533))
