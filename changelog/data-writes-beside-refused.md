### Fixed

- **Shared data of an artifact is saved even if someone else loses access at that moment.** Before, writes that arrived together could all fail with "Artifact data is unavailable". ([#192](https://github.com/puroman/reslope/issues/192))
