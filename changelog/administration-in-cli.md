### Breaking changes

- **Administration is in the command line, and its pages are gone from the website.** After `reslope login --allow admin`, `reslope admin` has accounts, artifacts, settings, the log and maintenance, and `reslope workspace` has workspaces, members and defaults; `reslope login --allow workspaces` is for the administrator of one workspace. Changing somebody else's artifact with a reason moved from Share to `reslope admin artifacts access`, for administrators of the server. The old addresses lead to [the guide](docs/CLI-ADMIN.md).
