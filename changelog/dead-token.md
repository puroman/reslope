### Fixed

- **A token that no longer works is always reported as such.** A revoked, ended or unknown personal or app token now gets `401` with a `code` that says why, where the server said "forbidden" or "not found" before. Requests without a token, and public artifacts, are answered as before. ([API](docs/API.md#public-addresses), [#497](https://github.com/puroman/reslope/issues/497))
