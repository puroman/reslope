### Fixed

- **A token whose account the server does not admit is no longer called unknown.** The API and the MCP address answer 401 with `token_not_admitted`, and the text says who is admitted. Before, the API said that the token may belong to a different deployment, and MCP called it invalid, expired or revoked. ([more](docs/API.md), [#501](https://github.com/puroman/reslope/issues/501), [#519](https://github.com/puroman/reslope/issues/519))
