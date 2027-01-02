### Changed

- **Every change made in the browser proves where it comes from.** A write signed with the session cookie now needs the exact address of the server and a token of that session. Nobody has to sign in again, and apps and programs that send a token work as before. A script that signs its writes with a copied cookie has to send the token too. ([details](docs/API.md#writes-with-a-session-cookie))
