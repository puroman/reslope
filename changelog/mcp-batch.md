### Fixed

- **A `/mcp` request with several messages gets through after the wait, or hears that it is too large.** Each try used up places although the request was refused, so it could be refused for ever. Now it takes the places of each kind at once or none. More than 20 messages or 240 file parts in one request (once and twelve times `RESLOPE_RATE_LIMIT_BURST`) are refused with 400 and the code `batch_too_large`. ([#533](https://github.com/puroman/reslope/issues/533))
