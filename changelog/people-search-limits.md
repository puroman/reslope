### Changed

- **An app connected to an account needs `artifacts:write` to find people.** Before, `artifacts:read` was enough for `GET /api/v1/users/search` and `GET /api/v1/authorization/subjects`, although the approval page describes it only as finding and opening your own artifacts. Too many searches from one account are now refused for a while, and the choice of people for a role shows only verified addresses. Reslope's own apps and the command line need no new permission. ([#432](https://github.com/puroman/reslope/issues/432))
