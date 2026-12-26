### Fixed

- **An open artifact with shared data notices by itself that its reader's session has ended.** The page loads again as soon as a request for the data is refused for that reason. It then shows what may be seen without that session, or asks to sign in if nothing may. Before, the data stood still until somebody clicked into the window. ([#524](https://github.com/puroman/reslope/issues/524))
