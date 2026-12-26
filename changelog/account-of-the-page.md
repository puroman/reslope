### Fixed

- **What you save goes to the account you opened the page with.** If you signed in as somebody else in another tab, an upload or a change in the old tab could be saved for the new account. It is now refused, and the page loads again for the account that is signed in.
- **The page no longer reloads for ever** when the server's answers disagree about who is signed in. It says so and offers another try.
- **Two tabs can no longer undo each other's choice of who can open new artifacts,** not even at the same moment. `PUT /api/v1/me/sharing/preferences` takes the `revision` you read as `expectedRevision`. ([details](docs/API.md#choose-a-sharing-default))
