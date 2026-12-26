### Fixed

- **Inviting somebody to a revoked share link is refused.** `POST /api/v1/artifacts/<slug>/shares/<shareId>/grants` answers 409 with `share_revoked`. Before, it answered 200, although the invitation opened nothing. The same goes for administrators. The apps and the command line do not use this address. ([#507](https://github.com/puroman/reslope/issues/507))
