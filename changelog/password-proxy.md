### Fixed

- **Connectors and automatic sign-in work behind a proxy that asks for a password.** A browser sends that password along in the `Authorization` header, and the server took it for a token. It refused to run a connector from a page and to let an artifact's owner set one up, and it never offered automatic sign-in. ([#526](https://github.com/puroman/reslope/issues/526))
