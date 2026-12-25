### Added

- **An app can tell which abilities of the reader an artifact declares before it opens it in a web view.** The answer of `GET /api/v1/artifacts/<slug>/preview-address` has a new field, `uses`, for example `["db", "downloads"]`. These do not work at that address, so the app can open such an artifact in the browser. ([API reference](docs/API.md#show-a-version-in-an-app))
