### Fixed

- **Docker images built from a private checkout now start correctly.** The web and API processes can read their bundled files even when the checkout was created with `umask 077`.
