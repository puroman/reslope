### Fixed

- **A request for a share link that is not valid JSON is refused, and creates no link.** Before, the server ignored such a body and created a link with the default terms, without the passcode or end date that was asked for. Starting an upload has the same check. A request without a body works as before. ([API](docs/API.md#public-addresses), [#496](https://github.com/puroman/reslope/issues/496))
