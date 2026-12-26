### Added

- **A program can sign in with a code to read only.** It asks for `"scopes": ["read"]` at `POST /api/v1/device/start`, and the page that allows it says so. The token does not end, and you can revoke it in Settings.
