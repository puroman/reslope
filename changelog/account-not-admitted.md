### Fixed

- **A token whose account the server does not admit is no longer called unknown.** The answer is 401 with `account_not_admitted`, and the text says who is admitted. Before, it said that the token may belong to a different deployment. ([more](docs/API.md), [#501](https://github.com/puroman/reslope/issues/501))
