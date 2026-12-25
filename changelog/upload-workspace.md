### Fixed

- **Finishing an upload with another workspace than it was started for is refused with a clear message.** Before, the workspace named at the end was ignored, and the artifact was published in the first one. ([API](docs/API.md#uploads), [#468](https://github.com/puroman/reslope/issues/468))
