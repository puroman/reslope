### Changed

- **`reslope login` says when an earlier sign-in still works.** Signing in again leaves the earlier token valid on the server, because another machine may use a copy of it. The command now names the command that ends it. If you stop `login` with Ctrl+C, it says where to end a token that you had just approved. ([details](cli/README.md#several-servers-and-accounts), [#289](https://github.com/puroman/reslope/issues/289))
