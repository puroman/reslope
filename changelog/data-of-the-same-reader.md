### Fixed

- **An open artifact shows shared data only to the person who opened it.** If somebody else signs in to the browser meanwhile, the open page no longer gets data as that person. If the same person was signed out and signs in again, it keeps its data. Before, an artifact that is not public lost it within 25 seconds and had to be loaded again. ([#517](https://github.com/puroman/reslope/issues/517))
- **`Reslope-Account` works behind a proxy that asks for a password.** The server refused a request with this header and a session cookie if the browser also sent that password. Only a token next to a session cookie is refused now.
