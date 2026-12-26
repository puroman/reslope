### Added

- **The server says how long to wait after too many requests.** When a rate limit of the API, `/oauth/token` or `/mcp` refuses a request (429), `Retry-After` has the seconds until it lets the next one through. The desktop app and the command line go by that time. Before, the app took a minute. ([#147](https://github.com/puroman/reslope/issues/147))
