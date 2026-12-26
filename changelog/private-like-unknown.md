### Fixed

- **An address of a private artifact answers like an unknown one in more places.** Comments, new versions, edits, rollbacks, tags, previews, ownership and connector keys now give the same 404 to people who cannot open the artifact. People who can open it but not change it still get 403. ([API](docs/API.md#artifacts), [#478](https://github.com/puroman/reslope/issues/478))
