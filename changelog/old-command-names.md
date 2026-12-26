### Breaking changes

- **The old command names of `reslope` no longer work:** `visibility`, `share`, `revoke-share`, `rollback`, `official`, `ls`, `list`, `search`, `rename`, `description` and `move`. Each stops with exit code 2, changes nothing and says the new name, such as `reslope visibility is now: reslope access`. Scripts that use one need the new name; the guides for agents have had them since 0.3.10. ([all new names](cli/README.md#renamed-commands), [#22](https://github.com/puroman/reslope/issues/22))
