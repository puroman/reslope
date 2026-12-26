### Fixed

- **Disabling an account also ends an app approval that was not used yet.** Before, an app approved just before the account was disabled could still sign in if the account was enabled again before the approval ran out, which takes one to ten minutes. ([details](docs/APP-SIGN-IN.md))
