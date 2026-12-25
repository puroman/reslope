### Changed

- **The command line stops when it cannot read its list of connections.** Before, it used the files of earlier versions, and could send a saved sign-in to another address on the same host. `reslope login` now also looks at the list before it opens the browser, and ends the new token on the server if it cannot be stored. `RESLOPE_TOKEN` and `--anonymous` still work. ([details](cli/README.md#several-servers-and-accounts), [#109](https://github.com/puroman/reslope/issues/109))
