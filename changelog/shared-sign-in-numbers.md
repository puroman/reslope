### Fixed

- For apps: the shared sign-in checks two numbers that a server sends. A waiting time that is no useful number counts as a minute, and the end of a session is left out if it is no number. ([#153](https://github.com/puroman/reslope/issues/153))
- For apps: `start` of the shared sign-in takes the name of a new connection, so that it is saved under that name at once. ([#278](https://github.com/puroman/reslope/issues/278))
