### Fixed

- **An artifact opened without signing in does not go on as somebody who signs in later.** If a person signs in to the browser in another tab, the open page gets no shared data as that person and cannot write as them. Before, it could until it was loaded again. ([#525](https://github.com/puroman/reslope/issues/525))
- For apps: `Reslope-Account: visitor` asks as a visitor. The server refuses the request if somebody is signed in.
