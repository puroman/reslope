# Administer a server without a browser

One whole job, from an empty server to daily work, for an agent or a person. The [command line guide](../cli/README.md) explains each command in full.

**These steps are for practice on a test server.** They change settings, close and delete an artifact, and disable an account. On a server in use, take
single steps, and first read the preview (`--dry-run`) where there is one. What has to be there before:

- An empty folder of your own, with `operator.token` (step 1) and `report.html`, any page with nothing real in it.
- Anna and Ben. Both have signed in to the server once in a browser, with confirmed addresses of a domain in `RESLOPE_ALLOWED_EMAIL_DOMAINS`. Anna's is in `RESLOPE_ADMIN_EMAILS`.

How to read the steps:

- **Exit code:** 0, unless the comment beside the command names another one. [What each code means](../cli/README.md#exit-codes)
- **Answer:** the comment names what to look for in the output of `--json`. `"status": "revoked" for LINK_ID` means the row with this ID.
- **Words in capitals,** such as SLUG and LINK_ID, stand for a value from an earlier answer. The comment there says which.

## 1. Install and connect

You need [Bun](https://bun.com/docs/installation) 1.5 or later and a copy of this repository.

<!-- not run: installation -->
```sh
bun install --cwd cli &&
bun run --cwd cli build &&
bun link --cwd cli &&
reslope --version
```

The operator token is the `RESLOPE_PUBLISH_API_TOKEN` of the server's `.env`. It may do almost everything: keep it in a file that only you can read, here `operator.token`.
Exit code 3 means that the server does not accept it, and 1 with `not_reachable` can also mean that its proxy keeps `/readyz` closed.

```sh
set +x                                    # the shell writes no command, and so no token, into a log
umask 077                                 # only you can read the files that follow
export RESLOPE_CONFIG_DIR="$PWD/profile"  # leaves your own sign-ins alone
export RESLOPE_URL=https://artifacts.example.test
export RESLOPE_TOKEN="$(cat operator.token)"
reslope server info --check --json        # "result": "ok"
reslope whoami --json                     # "tokenStatus": "operator"
reslope admin status --json               # "errors": []; read "warnings" too
```

## 2. Settings

`--dry-run` shows what a change does and changes nothing. Without a terminal, a change that needs a confirmation needs `--yes`.

```sh
reslope admin config get defaultVisibility createPolicy --json                          # "source": "environment"
reslope admin config set defaultVisibility=private createPolicy=login --dry-run --json  # read "effects"
reslope admin config set defaultVisibility=private createPolicy=login --yes --json      # "changed": true
reslope admin config set defaultVisibility=private createPolicy=login --yes --json      # "changed": false, so a repeat is safe
reslope admin config set defaultVisibility=public --json                                # exit 2, "code": "usage": it needs --yes
```

### Built-in templates

Server administrators can choose **Hide built-in templates** or **Show built-in templates** in the web template library. The change applies to every workspace. Personal and workspace templates and existing copies stay available.

```sh
reslope admin config set builtinTemplates=off --yes
reslope admin config set builtinTemplates=on --yes
reslope admin config unset builtinTemplates --yes
```

Unsetting restores the server default (`RESLOPE_BUILTIN_TEMPLATES`, normally `on`).

## 3. A workspace and its members

No command makes an account: it exists once its person has signed in. Guests cannot be added to a workspace. When `RESLOPE_ALLOWED_EMAIL_DOMAINS` is set,
a guest is everybody without a confirmed address in one of these domains.

```sh
reslope admin users list --query anna --json                                                   # "total": 1, "emailVerified": true
reslope workspace create design "Design team" --admin anna@team.example.test --dry-run --json  # "slugAvailable": true
reslope workspace create design "Design team" --admin anna@team.example.test --json            # WORKSPACE_ID is .workspace.id
reslope workspace members add design ben@team.example.test --json                              # "member.role": "member"
reslope workspace members set design ben@team.example.test --role admin --json                 # "changed": true, "member.role": "admin"
reslope admin users set-workspace ben@team.example.test design --json                          # "account.defaultWorkspaceId": WORKSPACE_ID, for new artifacts that name no other
reslope workspace members list design --json                                                   # "defaultWorkspace": true for ben@team.example.test
reslope workspace defaults show design --json                                                  # exit 1, "code": "personal_sign_in_required": see step 8
```

## 4. Tag groups, and the configuration as a file

[`server.yaml`](../cli/README.md#the-configuration-as-a-file) has the settings, tag groups, workspaces and members, and no secret. Change it with any editor; here `sed` does it.
`apply` removes nobody, unless you add [`--prune`](../cli/README.md#remove-what-you-deleted-from-the-file).

```sh
reslope admin tag-groups add client --label Client --json  # "changed": true
reslope admin export --out server.yaml --json              # "invalidSettings": []
sed 's/label: Client$/label: Clients/' server.yaml > wanted.yaml
reslope admin diff wanted.yaml --json                      # exit 6, "same": false, "serverChanged": false
reslope admin apply wanted.yaml --dry-run --json           # read "notDone": the steps and their effects
reslope admin apply wanted.yaml --yes --json               # "changed": true, "failed": null, "notDone": []
reslope admin diff wanted.yaml --json                      # "same": true, "differences": []
reslope admin apply server.yaml --yes --json               # exit 4, "code": "conflict": this file is older than the server
reslope admin export --out server.yaml --force --json      # "invalidSettings": []; start the next change from here
```

## 5. Publish and share

What the operator token publishes has no owner and is in no workspace. With `--tenant` it is refused; servers up to 0.3.9 ignore it. Give the artifact an owner.
The answer of `links create` has the address of the link, which is a secret. So it goes into a file, and only the ID is shown.
**`access SLUG team` opens the report.** From then on every signed-in person except guests can read it at its address, and usually edit it. Step 6 closes it again.

```sh
reslope publish report.html --title "Weekly report" --json                                   # "visibility": "private"; SLUG is .slug
reslope admin artifacts set-owner SLUG anna@team.example.test --yes --json                   # "artifact.ownerEmail": "anna@team.example.test"
reslope access links create SLUG --to ben@team.example.test --expires 30 --json > link.json  # "share.status": "live"; LINK_ID is .share.id
grep -o 'shr_[0-9a-f]*' link.json                                                            # prints LINK_ID
reslope access links list SLUG --json                                                        # "policy": "people" for LINK_ID
reslope access SLUG team --json                                                              # "access": "team"
```

## 6. When an artifact is open to too many

`admin artifacts access` and `export` need a reason each time, also to look. The server records it, and the owner of the artifact sees it.
An administrator of a workspace can use `access` for the artifacts in it, with [the power artifacts](../cli/README.md#administer-under-your-own-name).
Taking down closes the artifact for everybody except its owner, people with a role and administrators. `restore` and `undelete` bring back
[who could open it before](../cli/README.md#any-artifact-on-the-server), with its links.

```sh
reslope admin artifacts list --query weekly --json                                              # "state": "live" for SLUG; SITE_ID is .artifacts.0.id
reslope admin artifacts access show SLUG --reason "Asked for by its owner" --json               # "audience": "login": every signed-in person except guests
reslope admin artifacts access set SLUG --audience private --reason "Leaked link" --yes --json  # "after.audience": "private", "openToMore": false
reslope admin artifacts access links revoke SLUG LINK_ID --reason "Leaked link" --json          # "ok": true
reslope admin artifacts access show SLUG --reason "Check after the change" --json               # "mainLink.audience": "private", "status": "revoked" for LINK_ID
reslope admin artifacts export SLUG --reason "Asked for by its owner" --out found.zip --json    # "recorded": true
reslope admin artifacts take-down SLUG --reason "Contains client data" --yes --json             # "artifact.state": "taken-down"
reslope admin artifacts restore SLUG --json                                                     # "artifact.state": "live"
reslope admin artifacts delete SLUG --reason "Asked for by its owner" --yes --json              # "artifact.state": "deleted"
reslope admin artifacts undelete SLUG --json                                                    # "artifact.deletedAt": null
reslope admin log --target SITE_ID --json                                                       # "entries"; the log takes the ID, not the slug
```

## 7. Accounts, sign-in and maintenance

`disable` ends every sign-in, token and connected app of the person, and `enable` brings none of them back.
**`purge-deleted` removes deleted artifacts of the whole server for good,** once they are older than `RESLOPE_DELETED_RETENTION_DAYS`:
also those that nobody has looked at, at most 100 in one run. It has no preview; `reconcile` is [the only task](../cli/README.md#tag-groups-the-preview-key-and-maintenance) with one.

```sh
reslope admin log --limit 5 --json                                                                 # "olderMayExist": true
reslope admin users list --sort storage --limit 1 --json                                           # "nextCursor": "1", so there are more
reslope admin users disable ben@team.example.test --reason "Left the company" --dry-run --json     # read "effects"
reslope admin users disable ben@team.example.test --reason "Left the company" --yes --json         # "account.disabledReason": "Left the company"
reslope admin users enable ben@team.example.test --json                                            # "account.disabledAt": null
reslope admin config set signInPolicy=restricted signInDomains=team.example.test --dry-run --json  # read "effects": who is shut out
reslope admin maintenance run reconcile --dry-run --json                                           # "errors": 0
reslope admin maintenance run purge-deleted --yes --json                                           # "moreMayRemain": false
```

## 8. Under your own name

Instead of the operator token, an administrator can use their own account, here Anna, and the log names them. `login` prints an address and waits up to
10 minutes, until Anna has approved it in a browser. The [extra powers](../cli/README.md#administer-under-your-own-name) last 30 days.
`workspace defaults set … team` lets the members of Design open, and usually edit, what is published there from then on, unless its author chooses otherwise.

```sh
unset RESLOPE_TOKEN
reslope login --no-open --json                                                    # "signedIn": true
reslope admin status --json                                                       # exit 3, "code": "insufficient_scope"
reslope login --no-open --allow admin,workspaces,sign-ins --json                  # "scopes": ["admin", "workspaces", "sign-ins", "artifacts"]
reslope workspace defaults set design --audience team --comments on --yes --json  # "changed": true, "openToMore": true
reslope publish report.html --title "Design report" --tenant design --json        # DESIGN_SLUG is .slug
reslope open DESIGN_SLUG --print --json                                           # "opened": false; the address is "url"
reslope connectors show DESIGN_SLUG --json                                        # "connectors": [], "approval": null
reslope tokens create "Nightly report" --out nightly.token --no-open --json       # for another program; TOKEN_ID is .id
reslope tokens list --json                                                        # "name": "Nightly report" for TOKEN_ID
reslope tokens revoke TOKEN_ID --yes --json                                       # "ended": [TOKEN_ID]
reslope apps list --json                                                          # "apps": []
reslope logout --powers --json                                                    # "endedOnServer": true
```

## What needs a person in a browser

| What | What the command line prints |
| --- | --- |
| The first sign-in of each person at the company's sign-in page | Nothing: the account is in `reslope admin users list` afterwards |
| Approve `login`, `login --allow` and `tokens create` | The address to open. The command ends by itself after the approval |
| Allow an app that asks for access | Nothing: the app shows the address. `reslope apps list` has it afterwards |
| Approve a connector, store its key, or connect Google Docs or Linear: only the owner of the artifact | `reslope connectors show SLUG` gives the address under `approval`, as long as one of them is not live |
| Keep what was made in a browser without an account | Nothing: only that browser can do it, after signing in |
| Look at an artifact, or edit it by clicking | `reslope open SLUG --print` gives the address |
| Settings of one browser: theme, grid or list, recently viewed, unsent drafts | Nothing: they are stored only in that browser |
