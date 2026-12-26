### Fixed

- **The command line keeps the token of a separate link to itself.** With `--share-token` or `RESLOPE_SHARE_TOKEN`, content that contains the token is printed with `[redacted]` in its place, as it already was with the address of the link. A redirect to another artifact no longer takes the token along. ([#350](https://github.com/puroman/reslope/issues/350))
- **A change is not sent twice through an unusual proxy.** Once the server has shown that it is 0.3 or newer, a “not found” from a proxy no longer makes the command try the address of older servers. An answer that says `ok: false` or leaves out the new title no longer counts as done. ([#317](https://github.com/puroman/reslope/issues/317))
