### Added

- **The server says how long to wait after too many requests.** Every such answer (429) of the API, `/oauth/token` and `/mcp` has `Retry-After` with the seconds until the limit lets the next request through. The apps and the command line wait that long instead of guessing a minute. ([#147](https://github.com/puroman/reslope/issues/147))
