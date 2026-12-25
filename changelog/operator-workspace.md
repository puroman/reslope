### Fixed

- **Publishing or copying into a workspace with the operator token, or without signing in, is refused with a clear message.** Before, only folder and package uploads were refused. Everything else answered with success and put the artifact in no workspace. ([RBAC](docs/RBAC.md#http-api), [#373](https://github.com/puroman/reslope/issues/373))
