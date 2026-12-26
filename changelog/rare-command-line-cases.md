### Fixed

- **Two rare cases in the command line.** `reslope admin artifacts access show` no longer says that nobody has a role when the artifact is taken down while it looks. Commands that write a new file with `--out`, such as `admin export`, no longer replace a file that another program writes under the same name in that moment. ([#411](https://github.com/puroman/reslope/issues/411), [#349](https://github.com/puroman/reslope/issues/349))
