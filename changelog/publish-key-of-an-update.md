### Fixed

- **`reslope publish` no longer reports an earlier update as its own publication.** With an `--operation-key` that had already been used to update an artifact, on a machine without a record of it, the command could say "Published" and name that artifact, although it had sent nothing. It now stops with exit code 4 and asks for a new key. ([details](cli/README.md#resume-an-interrupted-write), [#274](https://github.com/puroman/reslope/issues/274))
