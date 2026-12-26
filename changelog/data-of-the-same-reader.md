### Fixed

- **An artifact that a signed-in person opened shows shared data only to that person.** If somebody else signs in to the browser meanwhile, the open page gets no data as that person and ends its own. Before, it could go on as somebody else until it was loaded again. If the same person was signed out and signs in again before the page next asks, usually within 25 seconds, the page keeps its data. ([#517](https://github.com/puroman/reslope/issues/517))
- **`Reslope-Account` works behind a proxy that asks for a password.** The server refused a request with this header and a session cookie if the browser also sent that password. Only a token next to a session cookie is refused now.
