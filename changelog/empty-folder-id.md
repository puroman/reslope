### Fixed

- **Sharing a folder with an empty ID is refused with 400.** Before, `POST /api/v1/me/sharing/scopes` showed a preview for it and then answered 500. Nothing was shared. The apps and the command line never send this. ([#506](https://github.com/puroman/reslope/issues/506))
