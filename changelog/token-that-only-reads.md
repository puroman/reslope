### Added

- **A personal token can be limited to reading.** Send `"access": "read"` to `POST /api/v1/me/tokens`. Such a token reads what you can read, also with the tools of an agent, and changes nothing. Settings, Apps and tokens, has the choice for a new token and shows which tokens can only read. The desktop app and the command line follow.
