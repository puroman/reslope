### Added

- **An app can tell whether an artifact uses shared data before it opens it in a web view.** The answer of `GET /api/v1/artifacts/<slug>/preview-address` has a new field, `sharedData`. Shared data does not work at that address, so the app can open such an artifact in the browser. ([API reference](docs/API.md#show-a-version-in-an-app))
