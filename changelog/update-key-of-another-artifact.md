### Fixed

- **`reslope update` no longer reports the result of another artifact.** With an `--operation-key` that had already been used for another artifact, on a machine without a record of it, the command could say "Updated" and name that other artifact, although it had sent nothing. It now stops with exit code 4 and asks for a new key. ([details](cli/README.md), [#274](https://github.com/puroman/reslope/issues/274))
