### Fixed

- **Sharing a folder with an empty ID is refused with 400.** Before, `POST /api/v1/me/sharing/scopes` took it for the whole library. If that was already shared, a confirmed request could change who sees it or stop the sharing; otherwise it answered 500. The apps and the command line do not send an empty ID. ([#506](https://github.com/puroman/reslope/issues/506))
