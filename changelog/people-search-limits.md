### Changed

- **An app connected to an account needs `artifacts:write` to find people.** Before, `artifacts:read` was enough for `GET /api/v1/users/search`, although the approval page describes it only as finding and opening your own artifacts. Too many searches from one account are now refused for a while. Reslope's own apps and the command line work as before. ([#432](https://github.com/puroman/reslope/issues/432))
