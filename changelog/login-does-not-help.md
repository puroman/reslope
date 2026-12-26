### Changed

- **`reslope` says when a server does not let your account in.** If the sign-in rules of the server exclude the account of a good token, commands say to ask an administrator instead of to sign in again, which would not help. They exit with 3 and `token_not_admitted`, and extra powers stay stored. `logout` no longer says that such a token has ended. ([exit codes](cli/README.md#exit-codes), [#501](https://github.com/puroman/reslope/issues/501))
