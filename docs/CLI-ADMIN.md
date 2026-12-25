# Administer a server without a browser

One whole job with the command line, from an empty server to daily work, for an agent or a person. The [command line guide](../cli/README.md)
explains each command in full; this page only gives the order and what to check.

- **Exit code:** 0, unless the comment beside the command names another one. [What each code means](../cli/README.md#exit-codes)
- **Answer:** the comment names what to look for in the output of `--json`.
- **Words in capitals,** such as SLUG and LINK_ID, stand for a value from an earlier answer. The comment there says which.

## 1. Install and connect

You need [Bun](https://bun.com/docs/installation) 1.5 or later and a copy of this repository.

<!-- not run: installation -->
```sh
bun install --cwd cli
bun run --cwd cli build
bun link --cwd cli
reslope --version
```

The operator token is the `RESLOPE_PUBLISH_API_TOKEN` of the server's `.env`. It may do almost everything, so never write it into a command.
Keep it in a file that only you can read, here `operator.token`. Exit code 3 means that the server does not accept it.

```sh
export RESLOPE_URL=https://artifacts.example.test
export RESLOPE_TOKEN="$(cat operator.token)"
reslope server info --check --json  # "result": "ok"; exit 1 and not_reachable can also mean that /readyz is closed from outside
reslope whoami --json               # "tokenStatus": "operator"
reslope admin status --json         # "errors": []; read "warnings" too
```

## 2. Settings

`--dry-run` shows what a change does and sends nothing. Without a terminal, a change that needs a confirmation needs `--yes`.

```sh
reslope admin config get defaultVisibility createPolicy --json                          # "source": "environment"
reslope admin config set defaultVisibility=private createPolicy=login --dry-run --json  # read "effects"
reslope admin config set defaultVisibility=private createPolicy=login --yes --json      # "changed": true
reslope admin config set defaultVisibility=private createPolicy=login --yes --json      # "changed": false, so a repeat is safe
reslope admin config set defaultVisibility=public --json                                # exit 2, "code": "usage": it needs --yes
```

## 3. A workspace and its members

An account exists once its person has signed in to the server in a browser. No command makes one, and a guest, whose address is outside `RESLOPE_ALLOWED_EMAIL_DOMAINS`, cannot be a member.

```sh
reslope admin users list --query anna --json                                                   # "total": 1, "emailVerified": true
reslope workspace create design "Design team" --admin anna@team.example.test --dry-run --json  # "slugAvailable": true
reslope workspace create design "Design team" --admin anna@team.example.test --json            # WORKSPACE_ID is .workspace.id
reslope workspace members add design ben@team.example.test --json                              # "role": "member"
reslope workspace members set design ben@team.example.test --role admin --json                 # "changed": true
reslope admin users set-workspace ben@team.example.test WORKSPACE_ID --json                    # new artifacts of Ben go there
reslope workspace members list design --json                                                   # "defaultWorkspace": true
reslope workspace defaults show design --json                                                  # exit 1, "code": "personal_sign_in_required": see step 8
```

## 4. Tag groups, and the configuration as a file

[`server.yaml`](../cli/README.md#the-configuration-as-a-file) has the settings, tag groups, workspaces and members, and no secret. Change it with any editor; here `sed` does it.
`apply` removes nobody, unless you add [`--prune`](../cli/README.md#remove-what-you-deleted-from-the-file).

```sh
reslope admin tag-groups add client --label Client --json  # "changed": true
reslope admin export --out server.yaml --json              # "invalidSettings": []
sed -e 's/auditRetentionDays: null/auditRetentionDays: 400/' -e 's/label: Client$/label: Clients/' server.yaml > wanted.yaml
reslope admin diff wanted.yaml --json                      # exit 6, "same": false, "serverChanged": false
reslope admin apply wanted.yaml --dry-run --json           # read "notDone": the steps and their effects
reslope admin apply wanted.yaml --yes --json               # "changed": true, "failed": null, "notDone": []
reslope admin diff wanted.yaml --json                      # "same": true, "differences": []
reslope admin apply server.yaml --yes --json               # exit 4, "code": "conflict": this file is older than the server
reslope admin export --out server.yaml --force --json      # start the next change from here
```

## 5. Publish and share

What the operator token publishes has no owner and is in no workspace, also with `--tenant`. Give it an owner.
The answer of `links create` has the address of the link. It is a secret: give it only to the people it is for.

```sh
reslope publish report.html --title "Weekly report" --json                       # "visibility": "private"; SLUG is .slug
reslope admin artifacts set-owner SLUG anna@team.example.test --yes --json       # "ownerEmail": "anna@team.example.test"
reslope access links create SLUG --to ben@team.example.test --expires 30 --json  # "status": "live"; LINK_ID is .share.id
reslope access links list SLUG --json                                            # "policy": "people"
reslope access SLUG unlisted --json                                              # "access": "unlisted": anyone with the link
```

## 6. When an artifact is open to too many

Each `access` and `export` command needs a reason. The server records it, and the owner of the artifact sees it.

```sh
reslope admin artifacts list --query weekly --json                                              # "state": "live"; SITE_ID is .artifacts.0.id
reslope admin artifacts access show SLUG --reason "Asked for by its owner" --json               # "audience": "unlisted"
reslope admin artifacts access set SLUG --audience private --reason "Leaked link" --yes --json  # "changed": true, "openToMore": false
reslope admin artifacts access links revoke SLUG LINK_ID --reason "Leaked link" --json          # "ok": true
reslope admin artifacts access show SLUG --reason "Check after the change" --json               # "audience": "private", "status": "revoked"
reslope admin artifacts export SLUG --reason "Asked for by its owner" --out found.zip --json    # "recorded": true
reslope admin artifacts take-down SLUG --reason "Contains client data" --yes --json             # "state": "taken-down"
reslope admin artifacts restore SLUG --json                                                     # "state": "live"
reslope admin artifacts delete SLUG --reason "Asked for by its owner" --yes --json              # "state": "deleted"
reslope admin artifacts list --state deleted --json                                             # "total": 1
reslope admin artifacts undelete SLUG --json                                                    # "deletedAt": null
reslope admin log --target SITE_ID --json                                                       # "action": "artifact.download"; the log takes the ID, not the slug
```

## 7. Accounts, sign-in and maintenance

`disable` ends every sign-in and token of the person, and `enable` does not bring them back. [What a maintenance task removes](../cli/README.md#tag-groups-the-preview-key-and-maintenance)
is gone for good, and only `reconcile` has a preview.

```sh
reslope admin log --limit 5 --json                                                                 # "olderMayExist": true
reslope admin users list --sort storage --limit 1 --json                                           # "nextCursor": "1", so there are more
reslope admin users disable ben@team.example.test --reason "Left the company" --dry-run --json     # read "effects"
reslope admin users disable ben@team.example.test --reason "Left the company" --yes --json         # "disabledReason": "Left the company"
reslope admin users enable ben@team.example.test --json                                            # "disabledAt": null
reslope admin config set signInPolicy=restricted signInDomains=team.example.test --dry-run --json  # read "effects": who is shut out
reslope admin maintenance run reconcile --dry-run --json                                           # "errors": 0
reslope admin maintenance run purge-deleted --yes --json                                           # "moreMayRemain": false
```

## 8. Under your own name

Instead of the operator token, an administrator can use their own account, and the log names them. `login` prints an address and waits up to
10 minutes, until the person has approved it in a browser. The [extra powers](../cli/README.md#administer-under-your-own-name) last 30 days.

```sh
unset RESLOPE_TOKEN
reslope login --no-open --json                                                     # "signedIn": true
reslope admin status --json                                                        # exit 3, "code": "insufficient_scope"
reslope login --no-open --allow admin,workspaces,sign-ins --json                   # "scopes" has the powers
reslope workspace defaults set design --audience login --comments on --yes --json  # "inherited": false
reslope workspace defaults show design --json                                      # "audience": "login"
reslope publish report.html --title "Design report" --tenant WORKSPACE_ID --json   # DESIGN_SLUG is .slug
reslope open DESIGN_SLUG --print --json                                            # "opened": false; the address is in "url"
reslope connectors show DESIGN_SLUG --json                                         # "approval": null: it has no connector
reslope tokens create "Nightly report" --out nightly.token --no-open --json        # for another program; TOKEN_ID is .id
reslope tokens list --json                                                         # "name": "Nightly report"
reslope tokens revoke TOKEN_ID --yes --json                                        # that program is signed out
reslope apps list --json                                                           # "apps": []
reslope logout --powers --json                                                     # "endedOnServer": true
```

## What needs a person in a browser

| What | What the command line prints |
| --- | --- |
| The first sign-in of each person at the company's sign-in page | Nothing: the account is in `reslope admin users list` afterwards |
| Approve `login`, `login --allow` and `tokens create` | The address to open. The command ends by itself after the approval |
| Allow an app that asks for access | Nothing: the app shows the address. `reslope apps list` has it afterwards |
| Approve a live connector, store its key, or connect Google Docs or Linear | `reslope connectors show SLUG` gives the address under `approval` |
| Keep what was made in a browser without an account | Nothing: only that browser can do it, after signing in |
| Look at an artifact, or edit it by clicking | `reslope open SLUG --print` gives the address |
