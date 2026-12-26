### Fixed

- **A page or folder is no longer published twice after a broken connection.** The browser now remembers for five hours an upload whose outcome it does not know, also after the page was closed. Before, only archives were remembered; on plain HTTP that is still so. ([#546](https://github.com/puroman/reslope/issues/546))
