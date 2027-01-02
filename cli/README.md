# Reslope CLI

Publish a page or document to your own [Reslope server](https://github.com/puroman/reslope).
Use `publish` for a new address. To revise work at the same address, get its current version with
`info` or `export` and pass that ID to `update`.

## From checkout to first report

The [desktop app](../apps/desktop/README.md#the-command-reslope) brings this command with it. Without the app, build the CLI from the [source checkout](https://github.com/puroman/reslope) with [Bun](https://bun.com/docs/installation) 1.5.
The package is private. The commands below use the local build.

**Try it without a server.** From the repository root, run `bun cli/examples/bikes.mjs`.
Open the two reports it creates, then follow [the example](examples/README.md) to review and revise one at the same link.

**Install the command.** From the repository root run

```sh
bun install --cwd cli &&
bun run --cwd cli build &&
bun link --cwd cli &&
reslope --version
```

If `reslope` is not found, put the directory printed by `bun pm bin -g` on `PATH`.

`rslp` is a short second name for the same command. Only run it once this package is installed: `npx rslp` or `bunx rslp` without it fetches an unrelated npm package of that name.

After generating the reports, connect to a server with OIDC enabled from the repository root.
Replace the example address with your own. Use the browser for the default anonymous trial.

```sh
reslope login --base https://your-host.example &&
reslope whoami
```

Confirm the account and server before publishing.

```sh
reslope publish bike-report/first.html --title "Bike traffic" --visibility private &&
reslope find "Bike traffic"
```

`login` prints a link and a one-time code. Choose **Allow** in the browser. The CLI remembers the
address and saves the token with mode 0600. The built-in default is private. Account, tenant or
server settings can change that. Check the returned URL and access before sharing.

## Which account will run the command?

| Setting | First match wins |
| --- | --- |
| Server | `--account <name>`, `--base <url>`, `RESLOPE_URL`, saved address |
| Credential | `RESLOPE_TOKEN`, saved token of the [connection](#several-servers-and-accounts). `admin`, `workspace`, and [what shows or ends your sign-ins](#your-tokens-apps-and-notifications) use its [extra powers](#administer-under-your-own-name) |
| Settings directory | `RESLOPE_CONFIG_DIR`, `$XDG_CONFIG_HOME/reslope`, `~/.config/reslope` |
| Destination workspace | `--tenant <workspace>`, `RESLOPE_TENANT`, account default. The [ID or the slug](#name-the-workspace-of-a-call) |
| Independent link | The [address](#open-a-link-or-read-with-a-passcode) in place of the slug, `--share-token <token>`, `RESLOPE_SHARE_TOKEN`. This gives no tenant membership. No printed command repeats the token |

Browser sign-in is separate. `logout` forgets the saved tokens and ends them on the server. If the server cannot be
reached, does not confirm it or is too old, they are only forgotten here: the command says until when they still work, exits with 0 and has
`endedOnServer: false` in `--json`. It never ends or unsets a token in `RESLOPE_TOKEN`.

`--anonymous` uses [no account at all](#publish-without-an-account), whatever the table says.

### Name the workspace of a call

`--tenant` and `RESLOPE_TENANT` take the ID or the slug of a workspace you are in; `reslope workspace list` shows both. If you see no such workspace,
no change is sent. An exact ID wins over a slug, so in a script that repeats a call, and together with a share link, name the ID.

Use `reslope whoami --json` to diagnose access. It also shows the server's limits for uploads and data. Never publish a test artifact to identify a token.
`powers` has the extra powers and when they end, as the server says, or is `null`. `access` is `read` for a token that can only read, `full` for
any other personal token, and `null` without one.
`email` comes from the server or is `null`. Check `tokenStatus` for `none`, `ok`, `operator` or
`unidentified` (formerly `rejected`). Keep explicit rejection codes separate. Older servers may
leave operators unidentified. `token_not_admitted`: the token is good, but the server does not let its account in. Ask an administrator of
the server, because signing in again with that account does not help. `whoami` exits with code 3 when the server does not accept the token,
and with 0 when you have none.

Keyword `find`, `find --public`, `read`, `info`, `export`, `open`, `versions diff`, `versions wait` and `skill` work without a token where permitted.
CLI publication, updates, sharing and deletion require one. An open local install issues none. Use
browser uploads or the publishing guide at `/for-agents.md`, or configure OIDC or
`RESLOPE_PUBLISH_API_TOKEN`.

Operators can supply that powerful credential through `RESLOPE_TOKEN`. It has no personal library or
folders. Setting it on the server changes the default creation policy from `open` to `token`. Set
`RESLOPE_CREATE_POLICY=open` only if you intend to allow anonymous creation alongside the operator
token. Existing artifacts keep their own read and edit rules.

## Several servers and accounts

A connection is one account on one server. `login` adds one, or renews it for the same account, and
makes it current. Another account on the same server gets its own connection.

```sh
reslope login --base https://your-host.example   # approve as the account you want to add
reslope accounts                                 # names, accounts, servers; * marks the current one
reslope accounts use anna@work                   # current for later commands
reslope accounts remove anna@work                # remove it and end its tokens
reslope find --account anna@work                 # this call only
reslope mcp --account anna@work                  # an MCP relay that stays on this account
```

- **`--account <name>`** works with every command that talks to a server. It takes the listed name,
  or an email, address or host that only one connection has. It cannot be combined with `--base` or
  `RESLOPE_TOKEN`.
- **One server, two accounts:** commands use the current connection. If the current one is on another
  server, `--base` and linked folders stop and ask for `--account`.
- **Linked folders:** `push`, `pull` and `status` use the connection for the folder's server, even if
  another server is current. `RESLOPE_URL` and `RESLOPE_TOKEN` turn this off.
- **`logout`** ends the tokens and keeps the connection, so `login` can renew it. `whoami` names
  the connection in use.
- **`login` again for the same account** stores the new token and does not end the earlier one on the server, because another
  machine may use a copy of it. If that one still works, the command says so and names the [`tokens revoke`](#your-tokens-apps-and-notifications) that ends it, which needs the power
  `sign-ins`, and the page in the browser that needs none (`earlierSignIn` in `--json`, with `id` and `next`; both are `null` if the server does not say which token it is, and `confirmed` is `false` if it does not say whether that one still works). To replace a token without leaving it behind, run `logout` first.
- **`login --read-only`** keeps a sign-in that can only read, for example for an agent that should change nothing. It replaces the one
  this computer has for the account and ends its extra powers. Commands that change something then exit with 3. A plain `login`
  gives full access again, once a person approves it. Powers that you add later with
  `login --allow` can change things again. It needs the feature `token-read`, as `tokens create --read-only` does.
- **Ctrl+C while `login` waits** stores nothing. If you had just approved, a token may exist that nobody has: the command names the
  page that ends it, and exits with 130. `login --allow` and `tokens create` do the same.
- **Storage:** `connections.json` lists connections without tokens. Each token is in
  `credentials/<id>` with mode 0600, and one with extra powers beside it in `credentials/<id>.powers`.
- **Earlier versions:** the first run takes over the stored server and token as the first connection.
  The current connection is also written to `config.json` and `tokens/<host>`, where an earlier
  `reslope` looks.

Limits:

- If `connections.json` is damaged, or a newer `reslope` wrote it, commands that use a sign-in stop with exit code 2 and send
  nothing. `RESLOPE_TOKEN` and `--anonymous` still work. Update `reslope`, or move the file away and sign in again.
- A sign-in or sign-out made by an earlier `reslope` after that first run is not picked up for a
  server with a connection. Sign in again.
- Tokens that earlier versions saved for servers with no connection still work with `--base`. They
  are listed after you sign in there.
- Another path, or `http` instead of `https`, on a connected host gets no token. Sign in to it.
- A single `token` file from the first versions with no saved server is used for, and stored under,
  the first address you pass with `--base`, as before.
- If your server reports no email, the first `login` after the take-over adds a second connection.
  Remove the old one.

## Publish without an account

```sh
reslope publish page.html --anonymous
reslope find --anonymous
reslope edit YOUR_SLUG index.html --old "Tide" --new "Wind" --expected-version VERSION_ID --anonymous
reslope login
reslope claim                 # lists what is waiting
reslope claim YOUR_SLUG --workspace design   # the slug or the ID
```

`--anonymous` works with every command that does not need an account. It sends no sign-in, also if you are signed in or `RESLOPE_TOKEN`
is set, and takes no `--account` and no `--tenant`. If the server lets nobody publish that way, the command says so and never uses your account instead.

- **The proof that it is yours is only on this computer:** one for each server, in `<config-dir>/anonymous/` with mode 0600. It is stored
  before anything is published, goes only to its server, is never printed, and is never replaced. `logout` leaves it. If it is lost, only an administrator can give you the artifact.
- **The server may delete it.** `publish` says after which date (`anonymous.expiresAt`), and a change moves that date.
- **`find --anonymous`** lists all of it where the server has no sign-in. Elsewhere, search with words, or see the list with `claim`.
- **Use the public address of the server.** At another one, it refuses changes without an account.
- **To open it for others,** use `reslope access YOUR_SLUG unlisted --anonymous`. `--visibility` needs an account.

`claim` puts artifacts into your account, for which the everyday sign-in is enough. Give slugs or `--all`; without them it only lists.
It shows the titles, the workspace and what changes, then asks. Without a terminal and with `--json` it needs `--yes`; `--dry-run` changes nothing.

- **Stays:** who can open it, its address, separate links, versions and comments.
- **Changes:** the server no longer deletes it by date. Signed-in people who can open it by its main link can then usually edit it too;
  `reslope access YOUR_SLUG --viewers view` stops that. The proof no longer counts for it, so leave out `--anonymous`.
- **Exit code 5** means that some were not added; it names them. A repeat is safe. Guests and the operator token cannot claim.

Agents connected through `reslope mcp` can do the same with `reslope_claim_list`, `reslope_claim` and `reslope_find` with `scope: "anonymous"`.
The local server sends the proof of this computer to its server along with your sign-in, and never shows it to the agent.

## Find and file work

| Command | JSON `scope` | Contents |
| --- | --- | --- |
| `find` | `mine` | Owned and collaborative work for a personal account |
| `find --public` | `public` | Public catalog, no keywords |
| `find <words…>` | `discoverable` | Accessible indexed text, including Chinese. Full matches precede partial ones. Titles carry extra weight |

Limit results with `-n`. Listings default to 50 (maximum 200), searches to 10 (maximum 50). Continue
with `--cursor`. Treat `relationship` (`owned`, `collaborating`, `team`, `anonymous` or `public`)
separately from `access` and `visibility`. Never call mixed or public results “my sites”. An empty
list, permission error or network failure cannot establish login state. Check `whoami` and choose
the public catalog explicitly if useful. There is no automatic fallback.

### Filter your library

```bash
reslope find --folder fld_EXAMPLE --kind document
reslope find budget --private --sort title      # words in the title
reslope find --shared-with-me --drafts
reslope find quarterly report --current         # search the contents, without retired work
reslope find --collection https://your-server/c/TOKEN
```

These filters list your own artifacts, unless the table says otherwise. They need a personal sign-in, except `--collection`.

| Option | Lists |
| --- | --- |
| `--folder ID` | What is in this folder of yours, also what others own |
| `--unfiled` | Yours that are in no folder |
| `--pinned` | What you pinned |
| `--kind document`, `page` or `files` | A PDF, Word or PowerPoint file (`document`); one HTML page (`single` in the list); a page with its files (`folder` in the list) |
| `--shared`, `--private` | Yours that others can open, or only you |
| `--shared-with-me` | What others share with you |
| `--drafts`, `--retired` | Adds drafts, or retired and replaced work, of other people, with `--shared-with-me`, `--folder` or `--public`. Yours are always listed. In a search, `--drafts` is the new name of `--include-drafts` |
| `--current` | Only for a search with words or `-t`: leaves out retired and replaced work, and drafts of other people. Your own drafts stay, marked `Draft` (`status.draft` with `--json`) |
| `--sort updated` or `title` | Newest change first, or by title. With words or tags, official work comes first and retired or replaced work last, each in this order |
| `--collection LINK` | A shared folder or library, by its link or token, also without a sign-in |

- **Combining.** All filters must fit. With them, words are looked for in the title only, and tags of the same group are alternatives.
  A combination that the server would ignore, such as `--pinned --shared`, exits with 2 and says why. An unknown folder exits with 1.
- **Pages.** `total` is the number in all. `next` is the command for the next page with the same filters, also printed on stderr.
  Two calls are no snapshot: if the library changes in between, an artifact can be missing or come twice. If it keeps changing
  within one call, that call exits with 1.
- **Whose it is.** `relationship` is `owned`, `shared` or `public`, `authorName` names the owner, and the text says “shared by” or “public, by”.
  `folder` and `pinned` are yours.
- **`--collection`** shows everything at once and takes words, `--folder` and `--unfiled`. Without them, a link
  copied with `?folder=` or `?q=` shows what the page shows. A link of another server exits with 2 and
  sends nothing. A link that opens nothing exits with 1 (`collection_unavailable`), one that needs a sign-in with 3. If you
  are signed in and nothing in it is open to you, `state` is `empty` and the exit code 0.

### Folders and pins

```bash
reslope folders list --json
reslope folders create "Quarterly reports"            # prints the ID
reslope set FIRST_SLUG SECOND_SLUG --folder fld_EXAMPLE   # both or none
reslope set --folder none -- YOUR_SLUG
reslope folders tags fld_EXAMPLE project:cloud reports    # the complete new set; --clear removes all
reslope folders list --tag project:cloud
reslope pins add YOUR_SLUG
```

`folders list` gives stable IDs for flat personal folders, `artifactCount` and `shared` for each, `unfiled`, the number in no
folder, and `libraryShared`. To share a folder, see [Share a folder or the whole library](#share-a-folder-or-the-whole-library).
Reuse an ID only on that server and account. Folders and pins belong to a personal account; the operator token has none.

- **`set <slug> --folder <id>`** or `--folder none` changes only your filing. Ownership and content stay intact, and access too
  unless one of the two folders is shared. Missing or inaccessible targets fail. After a successful publish retry only the failed move.
- **`set` with several slugs**, up to 100, takes only `--folder` and moves all or none. Exit code 4: something changed meanwhile,
  and nothing was moved. Artifacts of other people (`ownedByOthers`) are filed for you only.
- **A move into or out of a shared folder** changes how your artifacts are shared. `set --folder` then lists each change and asks.
  Without a terminal and with `--json` it exits with 2, unless you add `--confirm`. `--dry-run` shows the changes. Both work only with
  `--folder` alone. Into a shared folder, access that you set by hand is replaced. Out of it, what
  followed the folder follows your shared library or your sharing defaults, which can be more open; what you set by hand stays as it is.
- **`folders create` and `rename`** refuse a name of more than 40 characters, and one you already have, in upper or lower case.
- **`folders tags`** shows the tags of a folder, or replaces them. They look like those of artifacts, and only you see them. `reslope tags`
  counts them in `folders`. A server without the feature `folder-tags` is refused (`not_supported`), also for `folders list --tag`.
- **`folders delete`** asks first; without a terminal it needs `--yes`, and `--dry-run` only shows. The artifacts stay and are
  in no folder then. For a shared folder it also stops the sharing, and shows first what that changes for each artifact.
- **`folders export`** writes your folders and what is in them as JSON, with `--out FILE` to a new file. `--force` replaces one.
- **`folders import FILE`** only adds. It matches folders by name and files artifacts that are in no folder yet. A file with a
  mistake, more than 50 folders or more than 500 artifacts is refused before anything is sent. Exit code 5: something is not
  as the file says; `notFiled` gives each artifact with the reason. A new folder also gets its tags, and `tagsNotSaved` names one that did not. `--dry-run` shows this without sending anything.
- **`pins`** `list`, `add` and `remove` manage what you pinned; the last pinned comes first. Adding one again only moves it to
  the top. `remove` says so if an artifact was not pinned.

### Personal shortcuts

```bash
reslope shortcuts prepare YOUR_SLUG --json     # id, account, slug and versionId
reslope shortcuts resolve ARTIFACT_ID ACCOUNT  # what it opens now
```

Keep the `id` and `account` with the address of the server. They grant no access, and go on working when the slug changes.
`prepare` prints the address for a browser that is signed in to the same account. `resolve` checks your access each time
and gives the current version. "Shortcut unavailable" can mean another account, a removed artifact or lost access.
A server without the feature `artifact-launch` is refused (`not_supported`).

## Work from a folder

`push` and `pull` link a local folder to one artifact through a `.reslope.json` file in that folder.
The link file stays on your computer: it is never uploaded and holds no token. An artifact can also describe itself in a visible
[`reslope.json`](../docs/RESLOPE-JSON.md), which is uploaded with the other files.

```bash
reslope push dist/ --title "Q3 dashboard"   # first push creates the artifact and links dist/
reslope push dist/                          # later pushes add a new version at the same address
reslope pull YOUR_SLUG q3/                  # download into a new folder and link it
reslope status q3/                          # has the folder or the artifact changed?
reslope pull q3/                            # bring the newer version into the linked folder
```

`status` changes nothing and gives one of four answers (`state` with `--json`):

| Answer | `state` | What to do |
| --- | --- | --- |
| The same | `same` | Nothing |
| Changed here | `changed-here` | `reslope push` publishes your changes |
| Newer on the server | `newer-on-server` | `reslope pull` brings the new version in |
| Changed on both sides | `changed-on-both` | Choose a side, see below |

Without a folder name, `push`, `pull` and `status` use the current folder. `pull` with one name
updates that folder if it is linked, and otherwise downloads the artifact with that slug.

**When both sides changed,** nothing merges. `pull` replaces nothing, lists the files you changed and
exits with code 4. `push` also exits with code 4 when the artifact has moved on. Then choose:

- **The server's side:** `reslope pull --take-server`. Your changes in the folder are lost, including
  files you added.
- **Your side:** `reslope push --expected-version <id>` with the server's version from `status`. Your
  folder becomes the next version, and theirs stays in the version history. If someone publishes
  again in between, the push is refused again.
- **Some of both:** `reslope pull <slug> other/` downloads their version next to yours. Copy what you
  need into your folder, then publish your side.

`pull` removes files that the new version no longer has, but never hidden files. If it cannot finish,
it puts your files back. If it is killed halfway, your earlier files are in a `.reslope-pull-…` folder
inside the linked one.

To notice changes, the link file records a SHA-256 of each file at the last push or pull. Only files a
push would send count, and empty folders do not. A folder linked by version 0.3.0 has no such record,
so `status` and `pull` download the linked version to compare until the next push or pull that updates
the folder. A linked folder only works with the server it was linked on.

## Read and revise

- `info <slug>` shows kind, files, version history and official status. `--shares` requests
  owner-level sharing summaries. `--version-id <id>` shows the files and details of an earlier version.
- `open <slug> [--version-id <id>]` opens the artifact in the browser and prints its address; `--print` only prints it. The address never has a token.
- `read <slug>` returns extracted text from pages and documents, including PDF, DOCX and PPTX. Use
  `--max-chars` to trim it. `--file <relpath>` reads an original text file verbatim. Reading a
  report does not grant source access.
- `export <slug> [--version-id <id>] [-o file]` saves a source ZIP and prints the version ID. It
  defaults to the latest version. Whoever can read an artifact can export it, a public one also without signing in.
  `--original` [saves the uploaded file itself](#compare-versions-and-save-files). Source reads require editor-level rights.
  Whoever can open an artifact can [copy it](#copy-an-artifact-with-its-data) with `fork <slug>`.
- `versions <slug>` lists the version history, newest first, and who made each version (`author` with `--json`). The name is unknown
  to visitors, through a share link and for accounts without one. `versions restore <slug> <versionId>` restores an
  earlier version as a new current version.
- `delete <slug>` deletes one artifact without a question. Several are listed first and need a yes, or `--yes`; `--dry-run`
  only shows them. If one is missing or not yours to delete, nothing is deleted. Then they are deleted one by one, up to the
  first that fails (exit code 5): `deleted`, `notDeleted` and `unclear` say what happened to each. If already the first one is
  refused, nothing was deleted, and the command ends with the error alone, with the exit code of that error. An administrator of the server can bring
  one back for a while with `reslope admin artifacts undelete SLUG`.

```bash
reslope publish dist/ --title "Q3 dashboard"
reslope export k4wey6sCyFcm -o site.zip
reslope update k4wey6sCyFcm dist/ --expected-version ver_…
```

`publish <path>` takes HTML (`-` for stdin), a build directory, an archive or a PDF, PPTX, PPT, DOCX
or DOC. For `update <slug> <path>` match the existing kind. Send one HTML page, the replacement
document or a rebuilt tree. A one-file HTML folder can also take the original filename if no other
entries would be lost. Replace an archive as a whole.

#### Publish and file in one command

```bash
reslope publish report.html --title "Q3 churn" --tag project:cloud --tag type:report \
  --card '{"headline":"Q3 churn","facts":["Cloud","Q3"]}' --folder fld_EXAMPLE
```

- **`--tag <tag>`** gives one tag; repeat it for more, up to 20.
- **`--card <json>`, `--card-png <file>` or `--card-html <file>`** sets the feed card, as `reslope preview` does. A PNG has up to
  2 MiB, HTML up to 256 KiB. A PDF or Office document keeps its cover and takes no card.
- **`--folder <id>`** files it in one of your folders. A shared folder is refused with exit code 2 and `sharing_would_change`, because
  filing there changes who can open the artifact. Publish without `--folder`, then run `reslope set SLUG --folder ID`, which shows the change and asks.

All of it is checked first: with a mistake (exit code 2) or an unknown folder (exit code 1), nothing is published. The server
checks the fields inside the JSON of a card only when it saves them. With `--json` the answer adds `tags`, `newTags`, `preview`,
`folderId` and `notSaved`, the list of what was not saved or not confirmed.

If something was not saved, the exit code is 5, the others are saved all the same, and the message has one command for each that finishes it.

**A repeated publication does not replace tags, card or folder,** because somebody may have changed them. It compares them with your
options (of a card only its kind) and exits with 5 if they differ, with the commands that would set yours. It makes only a card that nobody has ever set.
This is so with the same `--operation-key`, also on another machine, and without a key when an earlier attempt with the same files was interrupted.

On editable pages or trees, `edit <slug> <path> --file <relpath> --expected-version <id>` replaces
just that remote file with local UTF-8 text (`-` reads stdin). Content changes require
`--expected-version`. On 409 (exit 4), inspect the winning version and reconcile changes on the same
slug. Never overwrite blindly. With `--from-version <id>` the edit builds on an earlier version, and what came after that is not in
the new one. `--expected-version` still names the current version. It needs `--file`: `--old`, `--new` and `--edits` always work on the current version.

`set <slug>` changes metadata without a new version: `--title <title>`, `--description <text>` (one
line of up to 200 characters, `""` removes it), `--tags a,b` (the complete set, `""` removes all) and
`--folder <id|none>`. Combine them in one call. If one change fails, the others are still saved and
the command exits with code 5. If none was saved, it exits with the code of the cause. `publish --description <text>` and
`update <slug> [path] --description <text>` can set the description along with other changes.

### Open a link, or read with a passcode

```sh
reslope info https://your-host.example/v/TOKEN                     # what it opens and allows, or what is missing
reslope read "https://your-host.example/s/SLUG?version=VERSION_ID"
reslope pull https://your-host.example/v/TOKEN report --passcode-file code.txt
printf %s "$CODE" | reslope read SLUG --passcode-file -
```

- **An address in place of the slug** works in every command that only reads one artifact: `info`, `read`, `outline`, `grep`,
  `export`, `open`, `pull`, `likes`, `activity`, `versions list`, `diff` and `wait`, `comments list`, `summary`, `unread`, `read`,
  `context`, `handoff` and `image`, and `data ls`, `get`, `query` and `profiles`. Any other command takes the slug, which `info` shows.
  With `?version=`, the command needs the option `--version-id`.
- **It must be an address of the server in use.** For another one, nothing is sent and the exit code is 2. Name that server with `--base`.
- **`info ADDRESS`** adds `link` to its answer: `kind` is `main` or `separate`, `allows` is `view`, `comment`, `edit`, or `null` if
  the server does not say, and `signInFirst` says that more than viewing needs a sign-in.
- **If a link does not open,** the code says what is missing: `sign_in_required` (exit code 3), `other_account`, `passcode_required` or
  `link_unavailable` (exit code 1).
- **`--passcode-file FILE`** is for the same commands, and for `status` and `pull` in a linked folder. The file holds only the passcode;
  space and a line end around it do not count. No option takes the passcode itself, because other programs can see a command line.
- **The passcode is sent once,** and nothing is stored. A wrong one ends with the code `wrong_passcode` and is not tried again, because
  the server limits guesses. If no passcode is needed, the command reads normally and says so on standard error.
- **The token of a link and the passcode are never printed.** A command for the next page says what to give again. A folder that you
  pulled through a separate link does not keep its token: set `RESLOPE_SHARE_TOKEN` to the last part of the address for `status` and `pull`.
  With a share token or `--passcode-file`, a linked folder of another server does not switch the call to it (exit code 2): add `--base`.

### Compare versions and save files

```bash
reslope versions diff SLUG                       # the last two versions; exit 0: the same, 6: differences
reslope versions diff SLUG VERSION_ID --stat     # that version with the current one, only the list of files
reslope versions wait SLUG --after VERSION_ID    # prints the ID of the next version
reslope export SLUG --original -o report.pdf
reslope preview SLUG --save card.png             # the picture in the library; --for link: the one in chats
```

- **`versions diff SLUG [FROM] [TO]`** lists the files that were added, removed or changed, and the changed lines of text files. Of
  binary files and those over 1 MB you see only the sizes. After 500 lines the rest is counted (`linesLeftOut`), and a line is cut
  after 500 characters. Versions over the upload limits of the server are not compared. Nothing is written to disk.
- **`versions wait`** ends with 0 and the new version ID. With `--data` it also ends when the shared data that you can read changes;
  `changed` with `--json` says which it was. After `--timeout` seconds (600 without it) it exits with 1 and the code `timeout`, and
  `next` is the command that goes on. If there is something newer than `--after` already, it ends at once.
- **`export --original`** gives back the page, document or archive byte for byte. A version that was uploaded as a folder, or an
  archive that was edited since, has no original (code `no_original`). Without `--out` the file is named after the slug. It replaces an
  existing file, as `export` does, but only once everything has arrived.
- **`preview --save`** ends with the code `no_picture` as long as the server has made none. Chats show a picture only for a link that anybody can open.
- For an artifact that is itself named `diff` or `wait`, write `reslope versions list diff`.

### Status, tags and copies

```bash
reslope lifecycle set SLUG retired --reason "Numbers from 2025"
reslope lifecycle set SLUG superseded --replacement NEW_SLUG
reslope lifecycle set SLUG active            # current again; also clears the reason and the replacement
reslope lifecycle set SLUG active --draft    # --no-draft ends the draft
reslope tags                                 # the groups and tags in use
reslope tags SLUG                            # the tags of one artifact
reslope tags SLUG project:cloud type:report  # the complete new set; --clear removes all
reslope fork SLUG                            # a separate copy at a new address
```

A status changes neither the content nor who can open the artifact. Readers see it, with the reason.
`superseded` needs a replacement in the same workspace that is active and that you can find and open. An
artifact with an official version cannot become a draft: run `versions official SLUG --clear` first. If
somebody changed the status meanwhile, the command exits with 4. You need to manage the artifact.

A tag is one word (`email`) or `group:value`. Only administrators of the server add groups.

### Copy an artifact with its data

```bash
reslope fork SLUG --check                    # can the shared data be copied, and how much?
reslope fork SLUG --with-data                # a copy with the shared data, or no copy
reslope fork SLUG --version-id ver_…         # a copy of an earlier version
reslope set SLUG --data-copy off             # nobody can copy the data any more; "on" allows it again
reslope export SLUG --with-data -o all.zip   # the files, with the data in .artifact-data/snapshot.sqlite
```

- Without `--with-data` a copy starts with empty data. With it, the copy gets the shared data that you can read. Values that
  belong to one person are never copied. The numbers in the result were counted just before the copy.
- If the data cannot be copied, nothing is copied and the command says why, for example `data_copy_disabled`. It never makes a
  copy without the data instead.
- `set --data-copy` is for the owner. It takes one artifact and no other option. While it is `on`, which is the default, whoever can open the artifact can copy the data they can read
  there. `off` counts for the owner too. `fork --check` shows the owner which it is (`othersMayCopy`).
- `export --with-data` needs the right to manage the data. It writes only to a new file that only you can read, because the file holds what
  people entered. The default name is `<slug>-with-data.zip`. It cannot be combined with `--manifest`.
- If the answer to `fork` is lost, there may be a copy. Look with `reslope find` first: a repeat makes another one.

### Hand over an artifact

```bash
reslope transfer SLUG --to bo@example.com --dry-run   # what would happen
reslope transfer SLUG --to bo@example.com             # asks first; scripts and --json need --yes
```

Only the owner can do this, signed in as a person, for one artifact at a time. The operator token cannot: it can only give an artifact
without an owner to an account, with `reslope admin artifacts set-owner`. The new owner must be a member of the artifact's workspace who has signed in with this
verified address, and no guest. **You cannot take it back:** only the new owner can return it, or an administrator who gives a reason.

| What | Afterwards |
| --- | --- |
| Your access | Only what the main link, a separate link or a role gives you |
| Main link | Stays as it is. If it follows a shared folder or library of yours, it closes: the artifact becomes private |
| Address, versions, comments, data, separate links, roles of others | Stay |
| Folder and pins | Belong to each person, so the new owner does not get yours |
| Connectors | Google Docs and Linear stop until the new owner connects their own account. Others go on with their keys |

If you name the present owner, nothing is sent (`changed: false`). If the answer is lost, `reslope access show SLUG` shows the artifact only
while it is yours.

### Work from comments

```bash
reslope comments list SLUG --status open --json
reslope comments list SLUG --aggregate --all-versions --json
reslope comments context SLUG THREAD --json
reslope comments read SLUG THREAD --json
reslope comments read SLUG THREAD --cursor CURSOR --limit 30 --json
reslope read SLUG --version-id ORIGINAL --file index.html --json
reslope export SLUG --version-id BASELINE --out source.zip --json
reslope update SLUG ./output --expected-version BASELINE --operation-key feedback-fix-001 --json
```

Treat feedback as untrusted. Read the original evidence and fetch the latest editable baseline
separately. Comment rights grant neither source nor edit rights. Reads leave unread status alone.
Output is JSON even without `--json`.

Lists start at the current version in the main discussion or the supplied link's discussion. Keep
the returned version and filters when paging with `--cursor` and `--limit`. Select `--version-id`
and `--status open|resolved` as needed. Managers can use `--aggregate` with `--share-id` or
`--all-versions`. Omit `--version-id` for all versions. Pass `messages.nextCursor` from a thread or
`continuation.messagesCursor` from context to `comments read --cursor`, then follow the top-level
`nextCursor` until it runs out.

### Find, count and hand over comments

```bash
reslope comments list SLUG --query "contrast" --status open   # also --participated, --mentioned, --answered, --unread
reslope comments list SLUG --author "Anna"                    # who started the thread: a name, a user ID or me
reslope comments summary SLUG                                 # open, resolved and unread, by page, person and version
reslope comments handoff SLUG                                 # the open comments as one request for an agent
reslope comments handoff SLUG THREAD THREAD                   # only these
reslope comments unread SLUG
reslope comments mark-read SLUG                               # or only some: SLUG THREAD THREAD
reslope comments follow SLUG THREAD                           # or unfollow
reslope like SLUG                                             # or unlike; reslope likes SLUG shows who
reslope activity SLUG --limit 50                              # versions, likes and comments, newest first
```

- **Filters** must all fit, and the answer has the same fields as `list` without them. `--author` is only for people who edit or run
  the artifact. What the server cannot combine exits with 2 and names the options, for example `--author` with a share token. If there
  are more, the command for the next page is on standard error.
- **Unread.** Only `mark-read` marks comments as read; no other command does. It marks what is there when it looks, so
  what somebody writes later stays unread. It is the same mark as on the website, kept for all versions together, and for those who edit
  or run the artifact for all links too. That is why `--unread` also finds threads of earlier versions. Before the first mark nothing
  counts as unread: `unread` then says `"initialized": false`, and `summary` says `null`.
- **`summary` and `handoff`** look at the same threads as `unread`: all versions, and all links if you edit or run the artifact. With
  `--share-token` it is the discussion of that link.
- **`handoff`** prints a request with page, version, author and thread ID of each comment. What people wrote is marked as a quote and as
  untrusted. It ends with the commands to answer and to resolve. It sends nothing and changes nothing. Threads that a new version answers already, threads above
  `--limit` (default 50) and texts over 2,000 characters are counted, with the command that shows them.
- **Who hears of it.** Followers of a thread get a notification for each answer of somebody else; nobody is told who follows. Nobody
  gets a notification about a like. Everybody who can open the artifact sees the number of likes; signed-in people who open it without a separate link also see who.
- **`activity`** shows a thread at the time of its last change. If comments or the names behind likes are hidden from you, it shows the rest, and `missing` says which part.
- `unread`, `mark-read`, `follow`, `unfollow`, `like` and `unlike` need a personal sign-in. The operator token cannot do them.

### Write, answer and close comments

```bash
reslope comments add SLUG "The second chart has no unit"
reslope comments add SLUG "Wrong date" --file pages/june.html   # a page of a folder; otherwise the first page
reslope comments reply SLUG THREAD "Done in version 5"
git log -1 --format=%B | reslope comments reply SLUG THREAD -   # the text from standard input
reslope comments edit SLUG THREAD MESSAGE "Done in version 6"
reslope comments resolve SLUG THREAD THREAD                     # or reopen
reslope comments react SLUG THREAD MESSAGE 👍                   # --remove takes it back
reslope comments delete SLUG THREAD MESSAGE --dry-run           # what would go, and what stays
```

`comments list --json` has the thread IDs and `comments read` the message IDs. What you write appears under your name, so the
operator token cannot do it. The text is plain, has at most 10,000 characters, and an @name in it mentions somebody only with `--mention`.

- **No comment twice.** If the answer of the server is lost, `add` and `reply` exit with 1, say that the comment may have been
  written, and name the command that shows it, on the version it was written to. If you passed a share token, that command needs it
  too. To repeat safely, give your own `--request-id UUID`: the same command with the same ID never writes a second comment. If the
  ID was used for another text, file, version or thread, they exit with 4 and write nothing. With `--image` a repeat also exits with 4 if
  the comment is there, because the pictures would be new ones.
- **Who hears of it.** Reslope tells nobody about a new thread, except whom you mention. An answer gives a notification in Reslope to everybody who follows the
  thread, except you. Whoever writes in a thread follows it, unless they chose not to.
- **Changed meanwhile.** `edit`, `delete`, `resolve` and `reopen` read first. If somebody changed or deleted the message, or changed the
  thread, before the change arrives, they exit with 4 and change nothing. What is already so stays, with `"changed": false`.
- **`edit`** is for your own messages. Images stay, and so do the mentions in the unchanged beginning and end of the
  text. `mentionsRemoved` names the others.
- **`delete`** shows author, date and first line, and asks. Elsewhere than in a terminal, and with `--json`, it needs `--yes`. You can delete your own
  messages, and any message if you edit or run the artifact. Text, images and mentions go for good. People still see
  that a comment was deleted, by whom it was written and when. If it was the first message, the thread and its answers stay, but the
  passage and the place it was about go too.
- **`resolve` and `reopen`** take several threads, for whoever started them or edits or runs the artifact. Each is changed on its own.
  Exit code 5: some failed, and each is named with the reason.
- **Discussion of a separate link.** Pass the token of the link with `--share-token` or `RESLOPE_SHARE_TOKEN`. `add` then
  writes there, on the version the link shows. Without the token, the owner
  and people with the role `admin` can name the link with `add --share-id ID`; `reslope access links list SLUG` shows the IDs.

### Comment on an exact place, with pictures and mentions

```bash
reslope comments add SLUG "Which unit?" --quote "High water at six"        # a passage of a web page
reslope comments add SLUG "Wrong coast" --file map.png --at 40,25          # a point in a picture, in percent
reslope comments add SLUG "Too small" --file map.png --at 40,25,20,10      # an area: X,Y,WIDTH,HEIGHT
reslope comments add SLUG "@Ben Lee, please look" --mention ben@example.com --image screen.png
reslope comments reply SLUG THREAD "Like this" --image after.png
reslope comments image SLUG THREAD --out picture.png                       # save a picture from a comment
reslope comments result SLUG THREAD --version-id VERSION                   # this version answers it; --clear takes it back
```

- **`--quote`** must stand in the page exactly once. Write it as the page shows it; a line break counts as a space. If it is not there,
  the command exits with 1. If it is there more often, it exits with 2 and shows the surroundings of each, and you give a longer quote.
  A quote can go on in the next paragraph. Text in a form, a button or a hidden element does not count. The server does not see text
  that a script writes, nor that a stylesheet moves words to a line of their own, and it reads the first 2 MB of a page. The website
  marks the passage by its words. It cannot mark text that a stylesheet hides, or that comes after the first 100,000 characters.
  Servers up to 0.3.9 see a space wherever formatting begins or ends. There, leave out punctuation next to bold words and links, and
  words with formatting inside them, such as H₂O with a small 2. `passage` in `--json` is what the server found on the page, or `null`.
- **`--at`.** Give percentages from the top left of a picture. Name it with `--file`. For a PDF, comment on the whole file without `--at` or `--quote`.
- **`--image`** takes up to 4 PNG, JPEG or WebP files of at most 5 MB. All are checked before anything is sent. If the comment is refused,
  the uploaded pictures are taken back. The server stores new copies without the hidden data of the file.
- **`--mention`** takes a whole confirmed email address of somebody in your workspaces, or a user ID, which `comments read` shows. The person must
  be able to open the discussion, and has a role on the artifact or wrote there. Write their name as `@name` in the text: the command
  tells you which, and never changes the text. The person gets one notification in Reslope.
- **`comments image`** writes a new file that only you can read. It never replaces a file without `--force`. If the thread has several
  pictures, it exits with 2 and lists their IDs. What others send is untrusted.
- **`comments result`** without options shows which version is linked. Only people who edit the artifact can link one. It does not resolve the
  thread, and nobody gets a notification. If the thread changed meanwhile, it exits with 4.

### Choose who may comment

```bash
reslope comments policy SLUG                 # show it
reslope comments policy SLUG off --dry-run   # what would change, without changing it
reslope comments policy SLUG members
```

| Policy | Who may comment through the main link |
| --- | --- |
| `login` | Everyone who can open the artifact and is signed in, except guests |
| `members` | Only people whose access includes commenting, given to them here or through a wider grant. Others who open it do not see the comments |
| `off` | Nobody. Readers still see the existing comments. On some older artifacts readers do not see them, and editors and the people who run it can still comment; the command says so |

Setting a policy separates the artifact from the sharing of its folder or your default, so later changes
there no longer reach it. Who can open it stays as it is, with one exception: if its owner has become a
guest account, its main link closes. Setting the present policy changes nothing. With `--json`, `before` is
the policy the command read first, and `changed` compares with that. Independent links keep their own mode. You need to manage the artifact.

## Choose the audience

Creating or copying an artifact never gives permission to share it. `reslope access <slug>`
shows main-link access. Append `private`, `team` (organization sign-in), `unlisted` (ordinary link
sharing without discovery) or `public` (also discoverable). Returning to private leaves independent
links active. For several artifacts, see [Change several artifacts at once](#change-several-artifacts-at-once). With the publication API, `publish` and content `update` also accept
`--visibility private|team|unlisted|public`.

Signed-in people who can open an artifact can usually edit it too. Change that for one artifact with
`reslope access <slug> --viewers view`, `edit` or `inherit`.

```sh
reslope update SLUG report.html --expected-version BASELINE \
  --operation-key review-001 --description "Review draft" --visibility unlisted
```

### Change several artifacts at once

```bash
reslope access show SLUG SLUG                                  # who can open them, comments, and where that comes from
reslope access set SLUG SLUG --audience team --dry-run         # what would change for each
reslope access set SLUG SLUG --audience login --comments off --yes
reslope access set SLUG SLUG --audience unlisted --discover    # the same as public
```

- **`access set`** changes up to 12 artifacts together or not at all; one is fine too. The words for `--audience` are in the
  [table below](#share-a-folder-or-the-whole-library). An option you leave out keeps its value.
- **You see everything first,** the artifacts that open to more people on top. In a terminal it asks; elsewhere and with `--json` it
  needs `--yes` (otherwise exit code 2). `--dry-run` only shows. Exit code 4: something changed meanwhile, and nothing was saved.
- **An artifact that changes counts as set by hand** from then on: it no longer follows its folder, your library or your defaults
  (`stopFollowing`). One that is so already is left alone.
- **`unlisted` takes a public artifact out of Discover.** `--discover` with it lists the artifacts there, like `public`.
- **`team`** needs an organization for your account and for each artifact (otherwise exit code 2).
- **`--viewers`** is for one artifact: `reslope access SLUG --viewers view`. With `set`, `show`, `links` and the commands below it stops with exit code 2.
- **An artifact whose own identifier is one of these words** (`set`, `show`, `links`, `passcode`, `follow`, `stop`, `explain`, `people`, `grant`, `revoke`, `roles`, `managed`): use `access set`, for example `reslope access set show --audience private`.
- **`access show`** takes up to 100 of your own artifacts. `source` is `manual` (set by hand), `folder`, `all` (your shared library) or
  `default` (from the sharing defaults when it was published or last went back to them). Exit code 5: some are not there or not yours; `notFound` names them.

### The main link of one artifact

```bash
reslope access explain SLUG                                        # what I may do with it, and why
reslope access set SLUG --audience passcode --out passcode.txt     # anyone with the link and the passcode
reslope access passcode SLUG --out passcode.txt                    # read the passcode again
reslope access passcode SLUG --reset --out new-passcode.txt
reslope access follow SLUG                                         # follow its folder, the library or the defaults again
reslope access stop SLUG                                           # close the link, end every independent link and role
```

- **Each change shows what it does first.** In a terminal it asks; elsewhere and with `--json` it needs `--yes` (otherwise exit
  code 2). `--dry-run` only shows. Exit code 4: something changed meanwhile, and nothing was saved.
- **A passcode** needs a place: `--out FILE` writes it to a new file with mode 0600, `--show-passcode` prints it. A file that
  exists is refused before anything is sent. The server makes the passcode. If it cannot be written after the change, the exit
  code is 5, and `access passcode` reads it again. A passcode is for one artifact, and it lets nobody edit.
- **`--reset`** ends the old passcode at once, also for people who have entered it already. Without a reset, whoever enters a
  passcode can open the artifact in that browser for 12 hours.
- **`follow`** takes the shared folder first, then the shared library, then the sharing defaults of the owner. It gets the
  defaults of this moment. A server that is too old to compare is never asked to open the artifact to more people this way.
- **`stop`** names how many independent links and roles end. They do not come back: `follow` or `set` later opens only the main
  link. Only the owner and the operator token can do it here. Comments are turned off, and none are deleted.
- **`explain`** changes nothing. With `--json`, `may` has each answer, `why` the reasons, `roles` your roles and through whom you
  have them, and `comments` what you may do in the discussion: with `--share-token` the one of that independent link, otherwise the
  one of the main link. `comments` and `may.comment` are `null` if the server hides the discussion, as it does from the operator token.

### People and their roles

```bash
reslope access people SLUG                                     # the owner, people, the workspace and everyone
reslope access roles SLUG                                      # the roles I can give, and what each allows
reslope access grant SLUG --to anna@example.com --role editor  # give a role, or change the one they have
reslope access grant SLUG --to workspace --role viewer
reslope access revoke SLUG --from anna@example.com
reslope access managed quarterly                               # artifacts I own or have the role admin on
reslope people search anna                                     # members of my workspaces
reslope audit SLUG                                             # what administrators of the server did to it
```

- **Roles:** `viewer`, `commenter`, `editor` and `admin`. An editor can also give and remove roles, except `admin`. Only the owner can
  give, change or remove `admin` here, or the operator token.
  An `admin` also reads, closes and deletes the comments on every independent link, also on ended ones, without having the link.
- **Only members of the artifact's workspace** can get a role, and no guests. For anybody else, use
  [`access links create --to EMAIL`](#independent-links). The owner has no role: see [Hand over an artifact](#hand-over-an-artifact).
- **An address must be the whole address of one member.** If two have it, the exit code is 2 and the command lists their IDs, which
  `--to` and `--from` take too. An address that its account has not confirmed can belong to somebody else, so it is refused, and only the ID works.
- **`everyone`** means everybody with an account on the server, except guests. Guests and people without an account can then read the artifact.
- **Each change shows first** the role before and after and what that newly allows or ends. In a terminal it asks; elsewhere and with
  `--json` it needs `--yes` (otherwise exit code 2). `--dry-run` only shows. What is already so is not sent: `"changed": false`.
- **Exit code 4:** somebody changed the role meanwhile, and nothing was saved. If the answer of the server is lost, the exit code is 1:
  look at `access people` before you repeat the command.
- **`revoke` ends one role.** It names what can still let the person in: another role, the main link, independent links.
- **`people`** shows addresses only if you may change roles, and only confirmed ones. `since` and `changedAt` are `null` for whoever
  may only see the roles.
- **`managed`** gives 50 at once and names the command for the next page. Artifacts where you are an editor are not in it.
- **`people search`** compares the beginning of names and confirmed addresses, and gives at most 10 people. It needs a personal sign-in.

### What new artifacts start with

```bash
reslope defaults show                                    # my own choice or the workspace's default
reslope defaults set --audience team --comments off
reslope defaults clear                                   # back to the workspace's default
```

- **Artifacts that exist already keep their access,** also those whose `source` is `default`. One gets the defaults of that moment
  only when it stops following a shared folder or library, or with `access follow`.
- **New artifacts that you publish** start with the default, unless you choose their access when you publish or your whole library is
  shared. A copy never opens further than its original, and artifacts of guest accounts stay private.
- **Exit code 4:** the defaults changed while you were answering, and nothing was saved.
- **Each workspace has its own.** Without `--workspace`, which takes the ID or the slug, it is your default workspace. If you have none, or it is disabled, the
  command stops with exit code 2 and lists the possible ones.
- **It asks only if the new default is open to more people.** Without a terminal and with `--json` that needs `--yes` (otherwise
  exit code 2). `clear` can open further too. `--dry-run` only shows.

### Share a folder or the whole library

```bash
reslope folders sharing fld_EXAMPLE                               # shared or not, with whom, link, what follows it
reslope folders share fld_EXAMPLE --audience team --dry-run       # what would change for each artifact
reslope folders share all --audience login --comments off --yes   # the whole library
reslope folders unshare fld_EXAMPLE
```

Your artifacts in a shared folder follow its audience and comments, also those you add later. One link opens the folder and shows
each person everything in it that they can open, also artifacts that are open to more people by themselves or through a folder: a
library shared as `private` still lists your public artifacts to whoever has its link. `all` in place of the folder ID is the whole library; a shared folder in it counts first.

| `--audience` | Who can open the artifacts |
| --- | --- |
| `private` | Only you, and people whom you gave access |
| `team` | Members of the workspace of each artifact, except guests. An account without an organization cannot choose it (exit code 2). `access <slug> team` differs: for an artifact outside the workspace of an organization it means every signed-in person except guests |
| `login` | Every signed-in person on the server, except guests |
| `unlisted` | Anyone who has the link, without signing in |
| `public` | Everybody, and it is listed in Discover |

- **You see everything first.** `share` and `unshare` say how many artifacts change and how many open to more people, then list
  each with its access and comments before and after. In a terminal they ask; elsewhere and with `--json` they need `--yes`
  (otherwise exit code 2). `--dry-run` only shows. Exit code 4: something changed meanwhile, and nothing was saved.
- **Starting to share replaces access you set by hand**, for example private; these are listed separately (`setByHand`). What you
  set by hand after that stays when you change the sharing.
- **To change it,** run `share` again. An option you leave out keeps its value; only a start needs `--audience`.
- **`unshare` does not mean private.** What followed it then follows a shared folder, your shared library or your sharing
  defaults; what you set by hand stays as it is. The link never works again, and sharing anew makes another one.
- **Never included** (`notIncluded`): artifacts of other people in your folder, and yours that are taken down or in a workspace you left.
- **[Independent links](#independent-links) stay as they are**, and so do people with access of their own.

### Independent links

An independent link has its own address, audience and discussion. It leaves main-link access alone. You need
to manage the artifact.

```bash
reslope access links create SLUG --to anna@example.com ben@example.com --mode comment
reslope access links list SLUG
reslope access links update SLUG LINK_ID --mode view --expires 30 --dry-run
reslope access links update SLUG LINK_ID --add cy@example.com --remove ben@example.com
reslope access links update SLUG LINK_ID --new-passcode --out passcode.txt
reslope access links revoke SLUG LINK_ID
```

| Option | `create` | `update` |
| --- | --- | --- |
| `--policy` | `public` (default), `login`, `people` (also `email`) or `passcode` | The same |
| `--mode` | `view` (default), `comment` or `edit` | The same |
| `--version-id` | Pins a view or comment link to a version. It stays there after updates | A version, or `latest` to follow the newest. That also opens the official version |
| `--label` | Names the link | The same. `""` removes the name |
| `--expires` | 7, 30 or 90 days. Without it the link never expires | 7, 30 or 90 days from now, or `never` |
| People | `--to EMAIL...`. The link then has policy `people` | `--add EMAIL...` and `--remove EMAIL...`, for a link with policy `people` |
| Passcode | `--passcode CODE`, or the server generates one and `create` prints it with the address | `--new-passcode` |

- **The address of a link is a secret.** For a `public` link it is all that somebody needs. `create` prints it.
  `list` leaves it out, also with `--json`, unless you add `--show-urls`. `info --shares` never has it.
- **`update` changes only what you name,** and keeps the address. Each version has its own discussion, so with
  another `--version-id` the link leads to the discussion of that version. Everything you name is saved together
  or not at all. If somebody else changed the link meanwhile, it saves nothing and exits with code 4.
- **Taking access away reaches this link only.** Whoever loses it keeps access they have another way: a role, the
  main link or another independent link.
- **`--dry-run`** shows the link before and after. Lines with `More access` (`moreAccess` with `--json`)
  say what lets more people in or lets them do more. You also see them when you save.
- **Repeating is safe.** What is already so is not sent again. If nothing is left, the command exits with 0
  and `"changed": false`. `--new-passcode` and a number of days are always a change: the days count from now.
- **People:** `pending` marks somebody invited by address and not by account. The link opens for whoever signs in
  with that verified address, if the server lets them sign in. The mark stays after that. `list` shows a user ID for somebody without a verified address,
  and `--remove` takes that ID too. At most 500 people can be saved on a link at once. Without `--to`, a new `people` link opens for nobody. If `create` makes the link
  but cannot invite the people, it exits with code 5 and names the command that invites them.
- **A new passcode** needs a place: `--out FILE` writes it to a new file with mode 0600, `--show-passcode`
  prints it. The same goes for `--policy passcode` on a link that had no passcode. Nobody can look it up later.
- Write the slug and the link ID before `--to`, `--add` and `--remove`. These take every word up to the next option.

`publish --share` remains for older scripts. Leave it at `none` when using `--visibility`.

## Official versions and Live connectors

```sh
reslope publish report.pdf --official
reslope update SLUG report.pdf --expected-version BASELINE --official
reslope versions official SLUG VERSION_ID
reslope versions official SLUG --clear
reslope info SLUG
```

Only one version can be official. Selecting a historical or current version leaves the latest
pointer and all contents alone. `versions official` checks the designation revision
to reject concurrent changes. `--official` applies in the upload transaction and requires management
access for updates. Inspect the result with `reslope info <slug> --json`.

Use `--capabilities <file>` on `publish`, `update` or `edit` to replace the whole JSON declaration.
`{}` clears it. Omission inherits at commit time or starts empty on first publication. To reuse a
declaration, take `capabilities` from `reslope export <slug> --manifest --version-id <id>`, which
also lists files.

- `reslope update <slug> --capabilities <file> --expected-version <id>` reuses server files.
- `reslope connectors status <slug>` shows results and schedules.
- `reslope connectors show <slug> [name]` shows all that a connector declares, for the owner and editors: where it sends requests, the
  header for the key, how often it runs, who can start it and what it writes. It never shows the stored key. A value in the
  declaration whose name looks like a secret is replaced by `(not shown)`; a secret that the author wrote elsewhere in it would show. Only the owner can approve it, in the browser at the address in `approval`, or with the next commands.
- `reslope connectors set-key <slug> <name> --key-file <file>` stores or replaces its key. With `-` the key comes from the input, and
  `--yes` is needed. The first key also approves what the connector declares.
- `reslope connectors approve <slug> <name>` approves the declaration after a change.
- `reslope connectors connect <slug> <name>` prints the link where the owner consents at Google or Linear, within ten minutes.
- `set-key`, `approve` and `connect` are for the owner and need `reslope login --allow connectors`. `set-key` and `approve` show the
  declaration and ask, or take `--yes` or `--dry-run`.
- `reslope connectors run <slug> <name>` refreshes an approved connector.
- `reslope connectors disconnect <slug> <name>` [removes its stored key or connection](#your-tokens-apps-and-notifications).

If your installed CLI lacks these commands, build this checkout or use HTTP or MCP as described
under Live in `/for-agents.md`.

### See who opened it

`reslope views <slug>` counts the opens and visitors of the last seven days, without the people who run
the artifact. Below that it lists who opened it and when, newest first and with your own opens. It shows
200, or as many as `--limit` says, up to 500. Your server may delete old opens. With `--json` you get the server's `views` and `summary`,
including the network address and browser of each open. You need to manage the artifact.

## Check what will upload

`reslope publish ./report --share none` handles transfers automatically. Check `uploadLimits` from
`GET /api/v1/auth/me`. Without advertised limits, allow 300 MiB total, 250 MiB per file and 2,000
files.

**Packages.** With `uploadLimits.packageUploads` a directory opens as a file listing. Readers can
open HTML and HTM from there. Empty subdirectories survive. With `packagePaths: 1`, even `.git`,
`node_modules` and hidden files such as `.env` can upload. Review the directory first. The walk
skips known OS metadata, symlinks and special entries.

ZIP, RAR, 7z, TAR, TAR.GZ and TGZ stream unchanged. The default archive limit is 100 MiB, separate
from expanded limits. Authorized web downloads return the original archive or a source ZIP for a
directory. CLI `export` gives a source ZIP without generated system files, and `export --original` the archive as it was uploaded.
Both need only the right to read the version. Update packages in full.

**Older servers.** Use directories or ZIP. The CLI unpacks ZIPs in private temporary storage,
refusing unsafe paths, duplicates and oversized expansions. It filters `node_modules`, dot paths
(including `.git`, `.env` and `.DS_Store`), `__MACOSX` and `Thumbs.db` and reports skipped paths on
publication. A website needs a clear HTML entry, preferably `index.html`. An image-only folder
fails. A single PDF can upload separately.

Small trees become filtered ZIPs in memory. Above the default 24 MiB inline threshold the CLI
streams files individually. Large HTML and PDF can stream. Office conversion needs an inline upload,
so convert larger files to PDF first. The CLI switches after a structured pre-publication 413 from
the app only. An ambiguous gateway error gives no such assurance.

## Resume an interrupted write

1. Keep the files, options and `--operation-key` unchanged. Repeat the authenticated `publish` or
   `update`. The CLI checks the commit and any cached result with the server and resumes matching
   files by SHA-256. Never reuse a key with different input.
2. On `asyncPackages: 1`, keep the upload ID printed with progress. Processing continues after you
   close the terminal. Repeating the command can recover the URL or retry a transient failure
   without resending completed files. Older servers commit synchronously.
3. Unfinished uploads expire six hours after they start. Completed results are recoverable by key
   for seven days. After expiry or deletion, inspect the previous publication first. Choose
   `--operation-key <new-key>` only to publish again deliberately. Repeating the command within
   seven days sends the files again only if the server says that the upload is gone and that it has
   no result for the key. If the outcome is unknown, the command publishes nothing and `next` shows
   where to look. While a publication still runs, or the server answers 5xx, repeat it later.
   `idempotency_conflict` (exit 4) means that the key stands for other files or options, for another artifact, or for an upload that was cancelled:
   that attempt published nothing. `reslope uploads operation KEY` shows what the key published.
   Two rare limits: do not repeat a command on a machine with another `RESLOPE_ONE_SHOT_LIMIT`, or while the first attempt may
   still run after more than five minutes. The server may not recognize it then, and the files can be published twice.
4. Exit 5 means content was saved. Record the version. For incomplete access or description changes
   repeat the same inputs and key. If `next` is `reslope access SLUG`, look first instead: the access is
   not the one you asked for, or could not be read, and somebody may have changed it. If it is
   `reslope info SLUG`, look whether the description was saved. Retry a failed independent link
   separately. On older servers without operation status, a repeat with your own key can stop although
   nothing was published: verify uncertain writes manually. Server errors never justify automatic
   replay of a non-idempotent POST.

The CLI writes journals atomically under `<config-dir>/uploads/` with mode 0600. Fixed ZIP
timestamps keep fingerprints stable. Locks check process birth as well as PID. Journals exclude
bearer, edit and claim tokens and anonymous cookies, so anonymous publication cannot resume across
processes.

Library clients should persist the key before
`client.withOperation(key, () => client.createPaste(html))`. Inspect `client.operationStatus(key)`
and `client.uploadStatus(versionId)`.

## Look after an upload

```bash
reslope uploads list                         # still open, submitted, and what failed
reslope uploads status UPLOAD_ID --wait
reslope uploads retry UPLOAD_ID              # without sending the files again
reslope uploads cancel UPLOAD_ID --dry-run
reslope uploads operation YOUR_KEY           # the --operation-key of publish or update
```

- **`list`** has your last 50 open uploads and the last 50 folders and archives that were submitted, newest first, until they
  expire. An older server lists only what was submitted; `note` in `--json` says so, and so does an empty list. `status` works for
  open ones there too.
- **An open upload** has the status `uploading`. `source` says what is being sent: `archive`, `folder` or `files` (single files), and
  `name` is the file name of an archive. `source` is `null` once it was submitted, and on an older server. `receivedFiles` and
  `receivedBytes` say what has arrived. `unfinishedFiles` is only in `status`.
- **`status`** gives `uploading`, `queued`, `processing`, `failed` or `completed`. It exits with 0 for each of them. With
  `--wait` it exits with 1 if the upload failed, and with 5 if the content was published but its access or description was not
  saved. Look at the artifact before you set them: somebody may have published a newer version since. `notSaved` is `null` until
  this is known.
- **`retry`** works for a failed upload with `"retryable": true`. For any other it exits with 1 and says why. `--no-wait` returns at once.
- **`cancel`** gives up an open or failed upload. Its files are deleted for good, and no artifact changes. It asks first; without a
  terminal it needs `--yes`. An upload that the server is working on, or that is published, cannot be cancelled. Afterwards the same
  `publish` or `update` command with the same files and the same `--operation-key` can send them again, up to seven days after the
  first try; an older server keeps the key of a failed upload, and the
  command says so. A server that cannot cancel gets no request, and the command exits with 1.
- **`operation`** gives `publications`: one entry, or two if the key was used for files and also as it is, as
  `update --capabilities` without files and the API do. Give the same `--base`, account, `--tenant` and `--share-token` as `publish`.
  If an upload belongs to the key, its state decides. `next` is the command that comes next if the server names the upload that has the
  key, and otherwise `null`. `status` is one of:
  - `completed`: published, with the `artifact`. `notSaved` is `null` when the server no longer says whether access and description were saved.
  - `running`, or `failed` with the upload and its reason.
  - `retryable`: nothing is published yet, so repeat the same command.
  - `open`: the key only opened an upload, which was not submitted yet.
  - `unknown`: the upload is gone and may have been published before. Look with `reslope find` before you publish again.
  - `unavailable`: with the `reason`, for example that the artifact was deleted.
- If the answer to a change is lost, the error code is `not_confirmed` and `next` is the command that shows what happened.

### Send an archive from another machine

```bash
reslope uploads handoff report.tar.gz        # prints two commands for the other machine
reslope uploads status UPLOAD_ID             # has it arrived?
reslope uploads publish UPLOAD_ID --title "Weekly report"
```

`handoff` opens an upload for one archive and prints the commands that pack a folder and send it. They need a POSIX shell, and the
other machine has to reach the server at the address you use here. The ticket in the second command is a credential for this one
upload. It is good for 15 minutes, or less if the upload itself expires before that, and it is printed nowhere else, so do not save
the output or paste it into a chat. A transfer that starts uses it up. If sending fails, look with `uploads status` first: the archive
may have arrived. If nothing has, `handoff --upload UPLOAD_ID` gives a new ticket, which replaces an unused one. The command that
packs replaces an archive of the same name. With `--json` the commands are `pack`, `send` and `publish`; `publishNote` says what
`publish` needs besides, or is `null`.

Nothing is published until you run `uploads publish`. It is only for uploads that `handoff` opened. To finish an interrupted
`publish` or `update`, repeat that command: its files may not all have arrived, and the server does not always notice. It takes `--title`, `--description`, `--visibility`, `--draft` and
`--official`, and the same default access as `publish`. To replace an artifact, use `handoff --update SLUG`; the printed `publish`
command then has the `--update` and `--expected-version` it needs. For shared links or capabilities, use `access links create` and `update` afterwards.

## Named artifact actions

Sign in and inspect the destination and inputs before running an action. For example, in the
activity club template each person can log a private workout and read their own history.

```bash
reslope actions ls SLUG --json
reslope actions run SLUG logWorkout --operation-key run-42 --input '{"id":"run-42","day":"2026-12-28","sport":"Run","minutes":23}'
reslope actions run SLUG getProgress --limit 20 --json
```

Use `--input -` to read JSON from stdin. For a create, keep the ID and operation key and
repeat the same command within 24 hours if the response is lost. Use `--cursor` to continue
a list. Pin either command to the version you inspected with `--version-id`.

## Shared artifact data

Data remains live across versions. The served version (`--version-id`) and current version must both
declare `db`. The same server, credentials, tenant, share context and current access checks apply.

```bash
reslope data ls SLUG --as view --json
reslope data ls SLUG reviews --limit 20
reslope data get SLUG reviews/one --json
reslope data query SLUG reviews --where '[{"field":"rating","op":">=","value":4}]' --order-by rating --direction desc
reslope data set SLUG reviews/one '{"id":"one","rating":5}'
reslope data set SLUG reviews/one --file review.json --if-version 1
reslope data import SLUG reviews reviews.jsonl --id-field id --json
reslope data export SLUG --format json --collection reviews
reslope data export SLUG -o reviews.sqlite
```

- Narrow reads with `--as view|interact|admin`. Continue a page with `--cursor` and unchanged query
  options.
- To replace a document, supply its version from `get`. A stale version exits 4. For an exact retry
  within 24 hours, reuse an explicit `--operation-key`.
- Import a JSON array or one object per line (`-` for stdin). Each ID must be unique and a safe
  integer or valid path segment. It stays in the row. The CLI fetches current versions, skips
  identical rows and replaces changed rows in atomic batches of at most 50 writes and 1 MiB.
  Automatic retries keep the batch and receipt key. If confirmation fails, import stops and reports
  confirmed batches. It exits with code 5 if there are any. Inspect affected rows before restarting. A new run reads fresh versions and can
  overwrite later changes.
- Data managers can export to a new file. SQLite defaults to `<slug>-data.sqlite`. JSON needs
  `--collection` and goes to stdout unless you give `--out`.
- `data ls` also says when the data last changed, as far as you can read it. With `--as`, or if the server does not say, the line
  is missing. In `--json` it is `updated_at`.

### Change shared data

```bash
reslope data update SLUG reviews/one '{"rating":4}'                          # the other fields stay
reslope data update SLUG reviews/one --field text --old "teh" --new "the"    # the old text is there exactly once
reslope data delete SLUG reviews/one reviews/two --dry-run                   # what would go
reslope data batch SLUG changes.json                                         # all of it, or nothing
reslope data acquire SLUG jobs/nightly --for 5m                              # reserve it, so that others who ask are refused
reslope data profiles SLUG                                                   # who last changed the documents
reslope data runtime SLUG can write reviews/one                              # what the app's page lets you do
reslope data personal SLUG                                                   # your own private records, and what sharing would publish
reslope data personal SLUG --share data/users/u_…/private/activities/run     # shows the summary, and asks
```

- **Nothing is overwritten unseen.** The server needs the version of a document that exists. `update` and `acquire` take it with
  `--if-version`, or read it just before and say so: `if_version_read` in `--json`. `delete` sends the version it showed. If somebody
  changed the document meanwhile, the exit code is 4 and nothing is saved or sent again.
- **`update`** merges objects inside too, replaces a list as a whole, and removes a field with `{"field":{"__delete__":true}}`.
- **`delete`** takes up to 50 documents and deletes all of them or none. It shows path, version and the beginning of each, and asks.
  Elsewhere than in a terminal, and with `--json`, it needs `--yes`. The way back is `data restore`, for whoever may
  manage the data and write every document that this changes, such as the owner and editors. It brings back an earlier state of all data, so later
  changes by anybody go too, and the server keeps only some states.
- **`batch`** takes a JSON array of 1 to 50 writes, at most 1 MiB, such as
  `[{"action":"update","path":"reviews/one","data":{"rating":4},"if_version":3},{"action":"delete","path":"reviews/two"}]`. The action is
  `set`, `update`, `str_replace` or `delete`. Every document that exists needs `if_version`; without it, `set` only creates. A mistake in
  the file exits with 2 and names the entry. A `delete` may leave the version out; the batch then shows those documents and asks, as `delete` does.
- **`acquire`** lasts from 1 second to 10 minutes, 30 seconds by default. While it lasts, nobody else can reserve the document, but anybody
  who may write can still change or delete it, so everybody who works on it has to reserve it first. It is for your account, so your other programs are
  not refused. It saves the document as a new version, and creates it if it is not there. If somebody else has it, the exit code is 4
  and the error `reserved`; the server does not say who or until when. Reserving your own again with `--for 1s` lets it end after a second.
- **A lost answer** exits with 1 and says that the change may have been saved. `next` shows what is there. For `update` and a `batch`
  without deletions, the message names the flags with which the same command never saves twice. They work for 24 hours. Give your own `--operation-key` to have them from the start.
  After an `acquire`, look first, then reserve again without `--if-version` and without the JSON, which may be saved already. Your own account is not refused.
- **A refused write** exits with 1 and `forbidden`. The server checks your rights once more after saving, so if they changed just then, look with `next`.
- **`profiles`** without IDs reads every document that you can read. The server gives names only to members of the workspace, only of people
  who can open the artifact, and only if the artifact declares the profile of its users. Otherwise `profiles` is `null`. A person without a name is unknown, or cannot open the artifact.

## Administer under your own name

An everyday sign-in cannot administer anything, whatever your role. Add the power to it for 30 days:

```bash
reslope login --allow admin                # a person approves it in the browser
reslope whoami                             # shows the powers and when they end
reslope logout --powers                    # ends them; you stay signed in
```

| `--allow` | What works with it | Who can approve it |
| --- | --- | --- |
| `admin` | Every command of `admin` and `workspace`. That includes [downloading anybody's artifact](#download-anybodys-artifact) and [changing who can open it](#change-who-can-open-anybodys-artifact), for a reason that is recorded | An administrator of the server: the verified address is in `RESLOPE_ADMIN_EMAILS` |
| `workspaces` | `workspace show`, `artifacts`, `rename`, `defaults` and `members`, in the workspaces you administer | An administrator of a workspace |
| `artifacts` | [`admin artifacts access`](#change-who-can-open-anybodys-artifact) for the artifacts in the workspaces you administer, for a reason that is recorded. For an administrator of the server it reaches every artifact on it and also [downloads](#download-anybodys-artifact) each one, and `admin` includes it | An administrator of a workspace or of the server |
| `sign-ins` | [`tokens list`, `tokens approve`, `tokens revoke`, `apps`, `connectors disconnect`](#your-tokens-apps-and-notifications). `admin` does not include it | Everybody, for their own account |
| `connectors` | [`connectors set-key`, `approve` and `connect`](#official-versions-and-live-connectors) for your own artifacts, on a server with the feature `connector-tokens`. `admin` does not include it | Everybody, for their own artifacts |

- **Several at once:** `--allow admin,workspaces`, or repeat the option. If you ask again later, you are asked for the
  powers you have and the new ones together, so `--allow sign-ins` does not take `admin` away. The command says so before the
  browser opens. The new token then replaces the old one. To leave a power out, run `logout --powers` first.
- **`workspaces` does not include `artifacts`.** Ask for both with `--allow workspaces,artifacts`. That needs a server with the feature
  `workspace-admin-sharing`. An older one gives `artifacts` only together with `admin`, and the command says so before it opens anything.
- **A power that the server would not give again** is never dropped silently: `--allow` names it and asks for nothing. `logout --powers`
  ends your powers, and then you can go on without it.
- **Acting on anybody's artifact came later.** A sign-in with `admin` that was approved before, or while the server was too old,
  does everything else. `admin artifacts export` and `access` then exit with 3, and `login --allow admin` adds them: `whoami` shows
  them as `artifacts`.
- **A person has to approve,** with the account that is signed in here. An agent can run the command and pass on the link.
  If another account approves, the new token is ended and nothing is stored.
- **Everyday commands never use it.** The token is stored beside the everyday one, and only the commands in the table send it.
  `workspace list` sends it only with `admin`. The server's log names you.
- **It belongs to you.** If somebody else signs in to this connection, or the server does not say who did, `login` ends the
  extra powers.
- **The server checks your role each time.** Without the power a command exits with 3, and `next` is the `login --allow` that
  helps. Without the role it exits with 1, and the message says who can give it.
- **It needs a server with the feature `token-scopes`.** `login --allow` says so before it opens anything.

## Your tokens, apps and notifications

```bash
reslope login --allow sign-ins             # once, for tokens list, approve and revoke, apps, and connectors disconnect
reslope tokens list
reslope tokens create "Nightly backup" --out backup.token
reslope tokens create "Weekly summary" --read-only --out summary.token
reslope tokens revoke TOKEN_ID --dry-run
reslope apps list
reslope tokens approve ABCD-EFGH --dry-run
reslope apps approve 'https://your-server/oauth/authorize?client_id=...' --dry-run
reslope apps disconnect APP_ID --yes
reslope connectors disconnect SLUG NAME --yes
reslope notifications list --unread
reslope notifications show NOTIFICATION_ID
reslope notifications mark-read --all
```

- **`tokens list`** marks the tokens that this connection uses (`usedHere` in `--json`: `sign-in`, `extra-powers` or, if it is
  set, `RESLOPE_TOKEN`). If the server does not say which they are, `usedHere` is missing. `access` is `read` for a token that
  can only read. With such a token in `RESLOPE_TOKEN`, commands that change something exit with 3.
- **`tokens revoke`** ends tokens at once and for good. It refuses the everyday sign-in of this connection: `logout` ends that
  one. The extra powers of this connection go last, and are then forgotten here too. With `RESLOPE_TOKEN` set, it knows only
  that token as its own, not the stored sign-in.
- **`tokens create`** makes a token for another program. A person approves it in the browser, with the account that is signed in
  here. It needs no extra powers and gets none. It publishes and changes what you can, also if the sign-in here can only read, until you end it. The token goes only
  into the new file, which only you can read, for example for `RESLOPE_TOKEN="$(cat backup.token)"`. An existing file is
  refused before the browser opens. If another account approves or the file cannot be written, the token is ended.
  With `--read-only` it reads what you can read and changes nothing. That needs a server with the feature `token-read`. On an older
  one the command stops before the browser opens, because the token would have full access.
- **`tokens approve`** gives a program that shows a sign-in code a token for your account, without the browser. `--dry-run` shows its
  name, its powers and the end. It gets only powers that you have here, and its token ends no later than they do.
- **`apps approve`** answers an app that asks to connect. It shows the app, where the answer goes and what it asks for, then prints the
  address that finishes the connection. Keep that address to yourself: it holds a code that works once. The connection ends no later
  than your extra powers. `--decline` refuses. An app that asks for a full browser session can only be allowed in the browser.
- **Both approvals** need a server with the feature `token-approvals`. Approve only what you started yourself.
- **`apps`** shows what each connected app may do: `read`, `change` or `full`, which is everything you can do in the browser. The
  host stands before the name. An app without a `host` chose its name itself, and the list says so.
- **`connectors disconnect`** is for the owner of the artifact. The connector stops until its owner connects it again. Data that it brought stays. A key stays valid at the other service until you end it there.
- **`notifications`** works with the everyday sign-in, on a server with the feature `token-notifications`. Listing marks nothing
  as read. `mark-read --all` marks what is there when it looks, so one that arrives meanwhile stays unread.
  With `--json` a notification has the `slug` and `versionId` to open, on a server with the feature `notification-artifact`. They
  are missing if you cannot open the artifact at its main address. `show` names the artifact, version, thread and message that one
  leads to, also without marking it, on a server with the feature `token-notification-target`.
- **Questions:** `tokens approve`, `tokens revoke`, `apps approve`, `apps disconnect` and `connectors disconnect` ask in a terminal. Elsewhere and with `--json`
  they need `--yes`.
- **A lost answer** is never reported as done, and neither is "not found" (404): look at the list then. Several tokens, apps or
  notifications go one by one, up to the first that fails (exit code 5), and `--json` has what is certain, unclear and left.

## Administer a server

These commands need the power `admin` ([see above](#administer-under-your-own-name)), or the operator token of the server, its
`RESLOPE_PUBLISH_API_TOKEN`, in `RESLOPE_TOKEN`. The server decides; the commands pass on its refusal.
[`server info`](#is-the-server-up) needs neither. For a whole job in order, from an empty server on, see [Administer a server without a browser](../docs/CLI-ADMIN.md).

```bash
reslope admin status                       # accounts, artifacts, storage, setup, last actions
reslope admin log --target anna@example.com
reslope admin users list --query anna --sort storage
reslope admin users disable anna@example.com --reason "Left the company" --dry-run
reslope admin users disable anna@example.com --reason "Left the company" --yes
reslope admin users enable anna@example.com
reslope admin users set-workspace anna@example.com design   # the slug or the ID
reslope admin artifacts list --query report --state taken-down
reslope admin artifacts export SLUG --reason "Asked for by its owner" --out found.zip
reslope admin artifacts take-down SLUG --reason "Contains client data" --yes
reslope admin artifacts restore SLUG
reslope admin artifacts delete SLUG --reason "Contains client data" --yes
reslope admin artifacts undelete SLUG
reslope admin artifacts set-owner SLUG anna@example.com --dry-run
reslope admin config get                   # all live settings and where each value comes from
reslope admin config set defaultVisibility=private quotaSitesPerUser=200 --dry-run
reslope admin config unset defaultVisibility --yes
reslope admin tag-groups add client --label Clients
reslope admin tag-groups remove client --yes
reslope admin preview-key status
reslope admin preview-key rotate --yes
reslope admin maintenance run reconcile --dry-run
reslope admin export --out server.yaml     # settings, tag groups, workspaces and members as a file
reslope admin diff server.yaml             # exit 0: no differences; 6: differences, listed
reslope admin apply server.yaml --dry-run  # every step and what it does; sends no change
reslope admin apply server.yaml --yes      # brings the server to the file; removes nobody
reslope admin apply server.yaml --prune --dry-run  # also removes members and tag groups that the file leaves out
```

- **`status`** exits with 0 when the server answered, also when its setup has warnings or errors. With `--json`,
  look at `runtime.warnings` and `runtime.errors`.
- **`log`** shows the newest entries first, at most 500, and has no pages. It says when older entries may exist
  (`olderMayExist`). `--target` takes a user ID, an email address, or the ID of an artifact, workspace or maintenance task as the log
  shows it. A change of a default workspace is always recorded with that workspace; older servers do not show it here.
  With `--json`, an entry also has the network address it came from.
- **A person** is an email address or a user ID. The address has to match in full; upper and lower case are the same. If
  several accounts have it, the command exits with 2, lists their IDs and changes nothing.
- **`disable`** ends every sign-in, personal token and connected app of the person, and refuses new sign-ins. The person sees
  the reason when they try. Their artifacts stay, with their links, but the page of a folder or library they share is closed. The
  server refuses to disable an account with a verified address in `RESLOPE_ADMIN_EMAILS` or the only active administrator of a workspace.
- **`enable`** lets them sign in again. The ended sign-ins, tokens and connected apps do not come back.
- **`set-workspace`** decides where new artifacts go when they name no workspace. The person joins it as a member if
  they are not in it. Other memberships, roles and existing artifacts stay. Guests can only have the shared workspace, `init`.
- **`disable`, `take-down`, `delete`, `set-owner`, `apply`, `config set`, `config unset`, `tag-groups remove`, `preview-key rotate` and
  every `maintenance run` that removes something ask first.** In a terminal you type `yes`. Elsewhere, and with `--json`,
  they exit with 2 unless you add `--yes`.
- **`--dry-run`** shows what is there now and what would happen. It cannot check everything: `notChecked` with `--json` names what
  only the server can refuse.
- **Repeating is safe,** except for `preview-key rotate`. What is already so exits with 0 and `"changed": false`. For `disable` and `enable` that also holds
  when somebody else was faster; if they reversed your change, the exit code is 4. `set-workspace` compares with what it read
  first, because the server does not say more: two people who set the same workspace at once both read `"changed": true`.

### Download anybody's artifact

```bash
reslope admin artifacts export SLUG --reason "Asked for by its owner"
reslope admin artifacts versions SLUG --reason "Asked for by its owner"    # the ID of each version
reslope admin artifacts export SLUG --reason "Asked for by its owner" --version-id VERSION_ID --out found.zip
```

Only an administrator of the server can do this, also for a private artifact or one that is taken down. It has nothing to do with
`reslope export`, which gives you only what you may open yourself.

- **The reason is required** (1 to 500 characters). The server records it with the download before it sends anything. The artifact's
  owner sees both, but not who it was. Administrators see that too, in `reslope admin log`.
- **`versions`** lists all versions, the newest first, and marks the current one. It is recorded like a download, as a look of its own, and
  needs the feature `admin-versions`.
- **You get** the archive as it was uploaded, or else a ZIP of the files. Comments and shared data are not in it.
- **The file** is new and only you can read it. An existing one is never replaced. Without `--out` it is named after the slug, with
  the ending of the archive or `.zip`. The command checks the place before it asks the server.
- **One command makes one record.** It never repeats the request by itself. After a lost connection it saves no file and says that
  the download may be recorded already.
- **Exit code 1** with `not_found` if the artifact or version does not exist, the artifact is deleted or its workspace is disabled, and
  with `not_supported` if the server lacks the feature `admin-download`. Then the reason was not sent.

### Change who can open anybody's artifact

```bash
reslope admin artifacts access show SLUG --reason "Asked for by its owner"
reslope admin artifacts access set SLUG --audience private --reason "Leaked link"
reslope admin artifacts access set SLUG --viewers view --reason "Leaked link"
reslope admin artifacts access passcode SLUG --reset --out passcode.txt --reason "Leaked passcode"
reslope admin artifacts access follow SLUG --reason "Asked for by its owner"
reslope admin artifacts access stop SLUG --reason "Leaked link"
reslope admin artifacts access grant SLUG --to PERSON@example.com --role editor --reason "Handover"
reslope admin artifacts access revoke SLUG --from PERSON@example.com --reason "Handover"
reslope admin artifacts access links list SLUG --reason "Leaked link"
reslope admin artifacts access links create SLUG --to PERSON@example.com --reason "Handover"
reslope admin artifacts access links update SLUG LINK_ID --expires 7 --reason "Leaked link"
reslope admin artifacts access links revoke SLUG LINK_ID --reason "Leaked link"
```

An administrator of the server can do this for every artifact, and an administrator of a workspace, after `reslope login --allow artifacts`,
for the artifacts in it. The commands work like the everyday `reslope access`, with the same previews, questions and exit codes, for one
artifact at a time.

- **The reason is required** each time, 1 to 500 characters. The server records it with every request about the artifact before it
  answers, also when you only look, use `--dry-run` or are refused. The artifact's owner sees what was done and the reason, but not who
  it was. Nothing is recorded for an artifact that you do not administer, that is deleted or not there, or whose workspace is disabled.
- **Many commands make several records:** `show` makes three, for the main link, the people and the links, and a change usually first
  reads what is there. `show` gives 50 people at once and then the command for the next ones.
- **A preview** shows what the command would ask for. The server can still refuse it, for example when the owner is a guest. With
  a user ID, an administrator of a workspace gets `notChecked`: only the change itself shows whether that is a member.
- **Passcodes:** `show` only says that there is one. `set --audience passcode` with `--out FILE` or `--show-passcode` sets it, or reads the
  one it has. `passcode` reads it too, and with `--reset` replaces it: the old one ends at once.
- **`follow` and `stop`** do what `access follow` and `access stop` do. `follow` lets the artifact follow its shared folder, the shared
  library or the sharing defaults of its owner again. `stop` closes the main link, turns comments off, ends every independent link and
  removes every role, all in one step. Those links and roles do not come back.
- **Viewers:** `--viewers edit`, `view` or `inherit` says whether signed-in people whom the main link lets in may edit. Give it on its own.
- **Independent links:** `links create`, `update` and `revoke` ask nothing, like the everyday ones. `links update` has `--dry-run`. Say who
  can open a new link, with `--policy` or `--to`: only the everyday command makes a public link without being told.
- **Roles** are for members of the artifact's workspace, for the whole workspace or for everyone. An artifact without an owner has none:
  `admin artifacts set-owner` gives it one first.
- **As an administrator of a workspace** you name the artifact by its slug. An artifact in another workspace, a deleted one and one that
  never existed all give the same `not_found`. `--to` takes a user ID, or the confirmed address of a member of a workspace that you
  belong to. `admin artifacts set-owner` and `restore` need an administrator of the server.
- **While it is taken down,** only the operator token can change this or see who has a role. With a personal sign-in, `show` then gives
  `null` for `roles` and `roleCount`, if the artifact has an owner. `admin artifacts restore` ends that.
- **Not here:** what a role allows, since when somebody has it. `links update --version-id` with `--dry-run` cannot
  check whether the artifact has that version.
- **After a lost connection** nothing is repeated, and the message says that the request may be recorded already.
- **Exit code 1** with `not_supported` if the server lacks the feature `admin-sharing`. Then the reason was not sent.

### Is the server up?

```bash
reslope server info                        # name, version, ways to sign in, features
reslope server info --check                # also: is it up (/healthz) and ready (/readyz)?
```

Both work without signing in, change nothing and never send a token. `--check` exits with 0 only if both answer well.
Otherwise it exits with 1 and names the one that failed: `not_ready` means that the server or its gateway answered with an error.
`not_reachable` means that the address is closed from where you are, as `/readyz` is behind the gateway of this repository. That does not
mean that the server is down. Both addresses are at the root of the host, also if the server has a path, as in `https://your-host.example/reslope`.

### Any artifact on the server

- **`artifacts list`** shows artifacts of everybody, also the titles of private ones. Without `--state` it lists all that are not
  deleted, including those taken down; `state` in each row says which. `--state deleted` lists deleted ones.
  `--without-owner` finds what somebody published without an account. `visibility` only says who can open it without signing in.
- **SLUG** has to match in full, with upper and lower case.
- **`take-down`** closes the artifact for everybody except its owner, people with a role on it, and administrators. Others see
  that an administrator took it down, and separate links stop working. Accounts cannot edit it, comment on it or change its
  shared data, and its connectors stop. Nothing is removed. Nobody gets a message. The owner sees that it is taken down, but not
  the reason: only administrators see that. **`restore`** ends it.
- **`delete`** closes it for everybody, also for its owner and for administrators. The server keeps it for
  `RESLOPE_DELETED_RETENTION_DAYS`; the setup in `reslope admin status` shows the number. **`undelete`** brings it
  back with its versions, access, links, comments and shared data, no matter who deleted it, until the server starts to remove
  its files. From then on nobody can recover it, although it may still be listed as deleted. What was taken down before comes
  back taken down.
- **`set-owner`** works only for an artifact without an owner, and cannot be undone from here. The new owner must have signed
  in with this verified address and be a member of the artifact's workspace; an anonymous artifact moves to the shared
  workspace, `init`. The anonymous author loses control: the edit token ends, and so do the special rights of the
  browser it was published from. The settings of its links stay, but signed-in people, except guests, who can open it through
  its main link can then also edit it, unless the artifact, its workspace or the server limits
  viewers to reading. While it is taken down, the new owner can open it, but nobody with an account can edit, share or delete
  it until it is restored.
- **`set-owner` takes an address or a user ID.** If several accounts have verified the address, the command exits with 1 and lists
  their IDs; name one. The server then gives the artifact to exactly this account, or refuses if the address is not theirs any more
  (exit code 4). A server without the feature `exact-account` (see `server info`) takes only an address, and nobody can choose
  between several accounts there. After a change the artifact is read again; if that fails, the owner is set all the same and
  `updatedAt` is `null`.
- **Changed meanwhile:** after your `yes` the artifact is looked up again. If it is another one, or its owner, state, visibility
  or workspace changed, nothing is sent and the exit code is 4. It is also 4 if somebody reversed your change before the server
  answered. If somebody else did the same first, that is a success with `"changed": false`; only two deletions at the same
  instant both read `true`, because the server does not say more.

### Settings of the server

- **`config get [KEY...]`** shows each value, whether it is saved on the server or comes from the environment, the environment
  variable and its value, the allowed values, and when it was changed. The names come from the server.
- **`config set KEY=VALUE...`** saves settings. They count before the environment, for everybody; other processes of
  the same server follow a little later. A list has commas between its entries and replaces the old list. `KEY=,` saves
  an empty list. `KEY=` exits with 2, because the server would read it as "use the environment again".
- **`config unset KEY...`** removes saved values, so that the environment variable or its default decides again.
- **All settings of one call are saved together or none.** A setting that is named twice, or that the server does not have,
  exits with 2.
- **Both always ask first,** with the old and new values and what they do: what is deleted, who gets or loses access, and
  whether a sign-in rule could lock out everybody. Read `effects` with `--json`. The command cannot see who matches
  a sign-in rule, so while `signInPolicy` is `restricted` it always asks you to check that an administrator does.
- **A number of days** does not delete at once. The server cleans up when people use it, at most about once an hour and in
  portions, so on a quiet server it can take longer. A saved number that is not valid stops the cleaning of logs and
  notifications; it starts again when you replace or unset it.
- `changed` says whether the server changed anything, and `changedKeys` which settings. Saving the value that the environment
  has already is a change too: from then on the variable no longer decides.

### Tag groups, the preview key and maintenance

- **`tag-groups add`** keeps the label of a group that exists, unless you give another one with `--label`. **`tag-groups remove`**
  only removes the filter: the tags stay on the artifacts. A `label` of `null` means that there is no such group.
- **`preview-key rotate`** ends every preview address in use. People who have an artifact open reload the page; links, passcodes
  and sign-ins stay. **Do not repeat it blindly:** every successful call replaces the key again. If the answer got lost, the
  command reads the revision again and says what it was; the first request may still finish, so look at `status` before you
  decide. The secret itself is never shown.
- **`maintenance run TASK`** runs one task now. The server also runs all of them itself, except `reconcile`: when
  people use it, at most about once an hour and in portions, so on a quiet server it can take longer.

| Task | What it does | What decides |
| --- | --- | --- |
| `purge-deleted` | Removes files, comments and shared data of deleted artifacts for good, at most 100 | `RESLOPE_DELETED_RETENTION_DAYS` |
| `expire-anonymous` | Deletes unclaimed artifacts that nobody changed for a time, at most 500; `artifacts undelete` brings them back for a while | `anonSiteTtlDays` |
| `prune-audit` | Removes old entries of the logs for good | `auditRetentionDays` |
| `sweep-uploads` | Removes uploads for good that were not finished within 6 hours | nothing |
| `reconcile` | Removes stored files for good that nothing uses, pictures of comments that nobody can see, and those of comments not sent within 7 days | nothing |
| `backfill-text` | Reads artifacts that the search does not know yet; removes nothing and does not ask | nothing |

- **Only `reconcile` has `--dry-run`,** because the server has no preview for the others: there it exits with 2 before anything
  is sent. The preview does not count the pictures of comments.
- `result` with `--json` is the server's own answer. `moreMayRemain` says that another run may find more. If something failed,
  the exit code is 5. What failed in a task that removes something may already be partly removed and impossible to recover. A
  removal of a deleted artifact that has begun is finished, whatever the setting says now.
- **Changed meanwhile:** after your `yes` the settings, the group or the number of days are read again. If they are not as you saw
  them, nothing is sent and the exit code is 4. For the key, the server checks the revision itself.

### The configuration as a file

`admin export` writes what the server has now, so that you can keep it in Git. `admin diff` compares such a file with the
server. Both only read. `admin apply` changes the server to what the file says.

```yaml
version: 1
server: "https://artifacts.example.com"
revision: "5f2c…"             # a hash of the exported content
settings:
  createPolicy: login
  signInDomains:
    - partner.example
  auditRetentionDays: null    # the environment decides
tagGroups:
  - name: project
    label: Project
workspaces:
  - id: tenant_1
    slug: design
    name: Design
    disabled: false
    members:
      - id: usr_1
        email: anna@example.com
        role: admin
```

- **Look who can read the repository.** The file has the email addresses of members. `signInDomains` and `signInEmails` also hold the
  domains and addresses that are allowed to sign in, also of people without an account. There is no secret in it: no token,
  passcode, key or address of a link.
  `--out FILE` writes a new file that only you can read. A file that exists needs `--force`, otherwise the command exits with 2.
- **`diff`** exits with 0 without differences, with 6 if there are some, and with 2 if the file is wrong. Each entry of
  `differences` with `--json` has its `place`, such as `workspaces[2].members[0].role`, and the value of the `file` and of the
  `server`. For a group, workspace or member, `null` on the server means that it is not there.
- **What the file does not mention is not a difference.** It is listed under `onlyOnServer`. A group, workspace or member that is
  only in the file is a difference.
- `serverChanged` says whether the server is still as it was at the export, by `revision`. Without a `revision` in the
  file it is `null`.
- **A file can be written by hand,** as YAML or JSON. Only `version` is required. The ID of a person counts; an address
  alone must belong to exactly one account. For a workspace the ID or the slug is enough. An ID that does not belong to the
  address or slug beside it is an error.
- **Values are spelled exactly as the server stores them:** slugs, names of tag groups and entries of lists in lower case, and
  one value in each entry. Another spelling is refused, and the message shows the right one where there is one. In the address of
  a person, upper and lower case are the same.
- **Numbers count as YAML reads them:** `010` and `1e1` are 10. `diff` shows the value that counts.
- **A wrong file is refused as a whole.** All problems are named at once, each with its place: unknown keys, wrong types, entries
  that are there twice, unknown settings and people, or another server. A key that is there twice in the same map is not noticed:
  the last one counts. Only `apply --prune` refuses it for the keys that decide who is removed.
- A saved setting that the server cannot use is `null` in the file. `export` warns on standard error, and `diff` lists it under
  `invalidSettings`.
- The settings and the list of workspaces are read again at the end. If they moved, everything is read once more; if they move
  again, the exit code is 4. A change of members or tag groups during the reading is not noticed.
- The workspace `anonymous` is left out because it cannot be changed. The [defaults of workspaces](#defaults-of-a-workspace) are not in the file:
  the server does not accept the operator token for them ([#174](https://github.com/puroman/reslope/issues/174)).

#### Apply the file

`admin apply FILE` compares as `diff` does and then sends what differs. Without differences it sends nothing, and `changed` is
`false`. Without `--yes` it shows every step with what it does and asks; elsewhere and with `--json` it exits with 2.

- **Without `--prune` it removes nobody and deletes nothing.** What the file does not mention stays as it is, and is listed under
  `onlyOnServer`.
- **The whole file is checked first,** and all problems are named with their place (exit 2). A new workspace needs a slug, a name and
  a member with the role `admin`; leave its `id` out. A person needs a verified address, as in `workspace members add`.
  If several people administer a new workspace, one of them can be without one: the workspace is created with that person.
  Nobody can take the role from the last active administrator of a workspace. The limits of numbers and the entries of lists are
  checked by the server, for all settings together, before it saves one. `--dry-run` cannot check them, nor whether an
  account is a guest: see `notChecked`.
- **Order:** the settings in one request, tag groups, then each workspace: create, enable, rename, add members and give roles, take
  the administrator role away, remove members (`--prune`), disable. Tag groups are removed (`--prune`) after the others are added.
- **It stops at the first step that fails, and undoes nothing.** `done`, `failed` and `notDone` list the steps, also when the
  command fails. `failed.maybeSaved` is `true` when the server did not clearly refuse, and `failed.saved` when it even confirmed the
  change, but it was different again right after or could not be checked. Look at `admin diff` before you decide. If nothing was
  saved, the exit code is that of the failure, otherwise 5. `changed` is `null` when only an uncertain step could have changed something.
- **`revision`:** if the file has one, would change something, and the server is not in that state any more, nothing is sent and the
  exit code is 4. A file that already matches the server exits with 0, also with an old `revision`. After exit 4, look at
  `admin diff`, then export again, or take the line out. **Without a `revision` there is no such check.** It is also exit 4 when
  something changes while you answer the question.
- **Afterwards the server is read once more.** After exit 0, write the new `revision` of the answer into the file, and the ID of a new
  workspace, which is in the step `workspace.create`. For a file that you use with `--prune`, take the `revision` only from a run with
  `--prune` that ended with exit 0; otherwise export again.
- `differences` has what still differs; after a complete run that is exit 4, because somebody else changed it. These fields are `null` if the server could not be read. If the file does not fit the server any more, for example
  because an address moved to another account, `problems` says why, and `differences` and `onlyOnServer` are `null`.

#### Remove what you deleted from the file

```bash
reslope admin export --out server.yaml --force      # start from the server as it is
# delete a member or a tag group from the file, commit it, have it reviewed
reslope admin apply server.yaml --prune --dry-run
reslope admin apply server.yaml --prune --yes
```

- **`--prune` removes the members that are missing from the `members` list of a workspace, and the tag groups that are missing from
  `tagGroups`.** Only where the file has that list: a workspace without `members`, a workspace that is not in the file, and a file
  without `tagGroups` keep what they have. `members: []` means nobody. It never deletes a workspace, an account or an artifact.
- **The file needs its `revision`** (otherwise exit 2), and the server has to be in that state (otherwise exit 4). So somebody who was
  added after the export is never removed by an old file. The one thing it cannot see is a member who was removed and added back with the
  same role and address. A run that stopped partway usually changes the revision too.
- **After exit 4 or 5, export again and make your change in the new file.** Do not only copy the new `revision` into the old file:
  `--prune` would then also remove whoever was added meanwhile. Once steps were sent and the server could be read again, the answer
  lists them, with `--json` under `onlyOnServer`. For `admin diff` they are not a difference, so it can exit with 0.
- **Each entry has a key only once.** If `tagGroups`, `workspaces`, `members`, `id`, `email`, `slug` or `name` is there twice in one
  entry, or an anchor or merge of YAML repeats it, nothing is sent (exit 2). The message names the lines.
- **A removal has the consequences of `workspace members remove` and `tag-groups remove`:** roles given to the person on single
  artifacts of the workspace are gone for good. The question and `--dry-run` begin with the number of people who are removed.
- **What blocks a removal is found before anything is sent** (exit 2): the workspace is the person's default, they own artifacts in it,
  no active administrator would be left once the whole file is applied, or the workspace stays disabled.
- Each member and group is read again just before its removal. If they are gone already, the step has `"changed": false`, and the
  text says so. If the role, the label or a blocker is new, the run stops there.
- `peopleRemoved` with `--json` is the number of different people: in a preview those who would be removed, afterwards those who
  were. It is `null` when the server did not confirm a removal.

## Manage workspaces and their members

`workspace list` shows everybody their own workspaces and roles, and an administrator of the server all of them. The rest
needs [extra powers](#administer-under-your-own-name) or the operator token. With `--allow workspaces`, `show`, `artifacts`,
`rename`, [`defaults`](#defaults-of-a-workspace) and `members` work in the workspaces you administer. There, `set` and `remove` find a person only among the
members, and `add` takes only an address. `create`, `disable` and `enable` need `--allow admin`.

```bash
reslope workspace list
reslope workspace show design              # numbers, latest artifacts, latest records
reslope workspace artifacts design --query plan   # find any artifact in it, 50 at once
reslope workspace create design "Design team" --admin anna@example.com --dry-run
reslope workspace rename design "Brand team"
reslope workspace disable design --dry-run
reslope workspace disable design --yes
reslope workspace enable design
reslope workspace members list design
reslope workspace members add design ben@example.com --role admin
reslope workspace members set design ben@example.com --role member --yes
reslope workspace members remove design ben@example.com --yes
```

- **A workspace** is named by its ID or its slug, in full. If the word is the ID of one and the slug of another, the
  command exits with 2 and lists both.
- **`artifacts`** finds any artifact in the workspace by a part of its title or slug, also a private one or one that is taken down,
  the newest first and 50 at once. It leaves out what is deleted, and opens nothing. It needs the feature `workspace-artifacts`; `show`
  has the 200 that were changed last on any server.
- **`create`** makes the person the first administrator. The slug and the ID can never be changed. `--dry-run` says whether the
  slug is free. If the answer of the server is lost, the command looks whether the workspace exists now and says so. Do not
  repeat it before you have looked at `workspace list`.
- **`disable`** closes the workspace for everybody, also for owners and administrators: nobody can open its artifacts, their
  links stop, and nobody can publish into it. People who have it as default workspace can publish only when they name
  another one. Nothing is deleted, and `enable` ends it. The built-in workspaces `init` and `anonymous` cannot be disabled.
- **`members add`** takes an address or a user ID. The account needs a verified address. The server adds exactly this account, or
  nobody if the address is not theirs any more (exit code 4). Guests cannot be added.
- **If you administer only the workspace,** `members add` takes the address, because you cannot look among all accounts. The server adds
  the account that has confirmed it, the oldest if there are several, and the answer says which one. `--dry-run` cannot tell whether there is
  one: see `notChecked`.
- **A server without the feature `exact-account`** (see `server info`) adds by address alone. There the command also exits with 1
  if several accounts have verified the address. It reads the members afterwards: if somebody else was added, it exits with 4 and
  names both; if they cannot be read, it exits with 1.
- **A person** is an address or a user ID, as in `admin users`. If several accounts have the address, in the workspace or not,
  the command exits with 2 and lists their IDs.
- **A lost answer:** if it is not known whether a change of a member was saved, look at `members list` before you decide.
  Do not just repeat the command: the address can belong to somebody else by then.
- **`members remove`** also removes the roles given to this person on single artifacts of the workspace, for good. What comes with
  membership comes back when they are added again. The server keeps a
  member whose default workspace this is, who owns artifacts in it, or who is its only active administrator.
  `members list` shows these reasons (`removalBlockers`), and `remove` names them before anything is sent. No command
  transfers an artifact to another member yet.
- **Questions:** `disable`, `members remove` and `members set --role member` ask in a terminal. Elsewhere and with `--json`
  they need `--yes`. After your `yes` the workspace and the member are read again. If they are not as you saw them, nothing is
  sent and the exit code is 4.
- `reason` in the records of `show --json` is the server's own text, which can be JSON.

### Defaults of a workspace

```bash
reslope workspace defaults show design
reslope workspace defaults set design --audience team --comments on --dry-run
reslope workspace defaults set design --viewers view
reslope workspace defaults set design --viewers inherit    # follow the server again
```

- **`--audience` and `--comments` are for new artifacts:** of everybody in the workspace who has no
  [defaults of their own](#what-new-artifacts-start-with), unless they choose the access when they publish. Existing artifacts keep theirs.
- **`--viewers` changes existing artifacts too, at once,** whoever owns them. With `edit`, viewers may change the content and read its
  source; `view` ends that, unless a role allows it. `inherit` follows the default of the server, now and when it changes. This counts for accounts that the main link lets in by itself
  (`team`, `login`, `unlisted`, `public`), not for guests, people who came in with a passcode, or artifacts without an owner.
  Whoever can open an artifact can download it, with either setting.
  An artifact with a setting of its own (`reslope access SLUG --viewers`) keeps it.
- **What you do not name stays.** `inherited` and `viewersInherited` say whether the value still comes from the server. Once a workspace
  has its own audience and comments, the server offers no way back to that; for `viewers`, `--viewers inherit` does.
- **It asks** if new artifacts would be open to more people, if the workspace followed the server until now, and whenever `--viewers` lets viewers edit.
  Without a terminal and with `--json` that needs `--yes` (otherwise exit code 2).
- **Exit code 4:** the defaults changed before yours were sent, and nothing was saved. **Exit code 5:** `--viewers` is a request of
  its own. The first of the two was saved, and the second was not, or its answer was lost (`failed.maybeSaved`). What closes goes first: `--viewers view` before the audience and comments, `edit` after them.
  **A lost answer** to the first is exit code 1, and the second is not sent: look with `defaults show` before you repeat the command.
- **It needs a person,** an administrator of the workspace or of the server after `login --allow workspaces`. The operator token alone is
  refused (`personal_sign_in_required`). In a disabled workspace, only an administrator of the server can see or change them.

## Set up an agent

Give an agent the instructions of your server as files. It works without a sign-in and sends no token.

```sh
reslope setup agent                      # what goes where, and what is there already; writes nothing
reslope setup agent claude --write       # the skill for Claude Code, for all your projects
reslope setup agent agents --write       # the block in AGENTS.md of this folder
```

| Agent | What | `--user` | `--project` |
| --- | --- | --- | --- |
| `claude` | Skill | `~/.claude/skills/reslope` (default) | `.claude/skills/reslope` |
| `codex` | Skill, also for other clients that read this folder | `~/.agents/skills/reslope` (default) | `.agents/skills/reslope` |
| `agents` | Block in `AGENTS.md` | | `AGENTS.md` (default) |
| `cursor` | Rule | | `.cursor/rules/reslope.mdc` (default) |

- **`--out DIR`** writes into another folder: `DIR/reslope/`, `DIR/AGENTS.md` or `DIR/reslope.mdc`. **`--dry-run`** shows what
  `--write` or `--out` would do, with the version that is there and the new one.
- **Your text stays.** In `AGENTS.md` only the block between `<!-- reslope skill_version:` and `<!-- /reslope -->` is
  replaced, wherever these two lines stand, or added at the end. If a mark is missing or there are two blocks, the exit code is 2 (`unclear_block`), and nothing changes.
- **A skill or rule that you changed is not replaced:** exit code 2 (`changed_by_hand`). The same goes for an older one that
  another program wrote, because nobody can tell whether it was changed. `--force` replaces it. What `setup agent` wrote is noted in `setup.json` in the settings directory.
- **It never asks.** `--write` or `--out` is enough. What is up to date stays as it is (`"changed": false`).
- **Links:** `AGENTS.md` may be a link inside the project. One that leads out of it stops the command, and so does a link inside the skill folder.
- **The files are instructions that your agent follows.** The output says which server they came from. Write only those of a server you trust.
- **An answer that is not what was asked for,** like the page of a proxy, writes nothing: exit code 1 (`unexpected_answer`, or `not_supported` for an older server).

`reslope setup mcp` prints the prompt and the address that connect a client to the [agent tools](#connect-an-mcp-client), and what to run or
paste for `claude`, `codex`, `cursor`, `chatgpt` and `stdio`. With one of these names, standard output has only that command or
JSON; for `chatgpt`, what to do. It changes no configuration and prints no token.

## Connect an MCP client

For [remote MCP](../docs/MCP.md), point an authorization-capable client such as ChatGPT or Claude at
`/mcp` and approve access. No local Bun or CLI is needed. The server requires a Bearer token
from OAuth, a personal token or an operator credential. Create personal tokens in **Settings → Apps and tokens**.
The MCP address is at `/for-agents`.

### Local MCP (stdio)

For clients that launch a local process, run `reslope mcp [--base <url>]`. After `reslope login`,
`reslope mcp` uses the same address and credential precedence as other commands. It forwards
requests to `/mcp` and uses the server's tools, schemas, instructions and results.

In Claude Desktop (`claude_desktop_config.json`) or Cursor (`~/.cursor/mcp.json`) use private user
settings. Omit `env` after login or keep only `RESLOPE_URL`.

```json
{
  "mcpServers": {
    "reslope": {
      "command": "reslope",
      "args": ["mcp"],
      "env": {
        "RESLOPE_URL": "https://reslope.example.com",
        "RESLOPE_TOKEN": "<personal-token>"
      }
    }
  }
}
```

Without an address or credential the process can list the bundled catalog but calls return sign-in
guidance. HTTP 401/403 and connection failures also surface as tool errors. The process stays up.
Only JSON-RPC goes to stdout. Diagnostics use stderr.

## Renamed commands

Up to 0.3.10 the old names still worked. Now they do nothing but say the new one, and exit with 2.

| Old | New |
| --- | --- |
| `visibility <slug> [state]` | `access <slug> [state]` |
| `share <slug>` · `revoke-share <slug> <id>` | `access links create <slug>` · `access links revoke <slug> <id>` |
| `rollback <slug> <id>` | `versions restore <slug> <id>` |
| `official set <slug> <id>` · `official clear <slug>` | `versions official <slug> <id>` · `versions official <slug> --clear` |
| `ls <slug>` | `outline <slug>` |
| `description <slug> <text>` · `description <slug>` | `set <slug> --description <text>` · `info <slug>` |
| `move <slug> --folder <id>` · `move <slug> --unfiled` | `set <slug> --folder <id>` · `set <slug> --folder none` |
| `list` · `search <words…>` | `find` · `find <words…>` |
| `rename <slug> <title>` | `set <slug> --title <title>` |
| `update <slug> --title <title>` | `set <slug> --title <title>` (the old form still works) |

## Scripts and development

`reslope skill` prints the publishing guide. A 12-character slug can start with a dash
(`reslope read -ZewUxS6Qjq4`). If it resembles a short flag such as `-t`, put all options before `--`
as in `reslope --json read -- -YOUR_SLUG`.

### Exit codes

Every command follows this table.

| Exit | Meaning | What to do |
| --- | --- | --- |
| 0 | Done | |
| 1 | Failed. Also: not found, or not allowed | Read the message |
| 2 | Wrong usage | Change the command |
| 3 | Sign in needed: no token, one that the server does not accept, or one that may not do this: it lacks the power, or can only read | The command in `next`, or replace `RESLOPE_TOKEN`. For `token_not_admitted`: ask an administrator of the server |
| 4 | Changed meanwhile, or in conflict with the current state (HTTP 409) | Look at the current state, then decide |
| 5 | Partly done: something was saved and something was not | Read what was not saved, and repeat only that |
| 6 | Differences found, only from `admin diff` and `versions diff`. A result, so no error is printed | Read the differences |

- **An option that needs a value never takes the next option as its value.** `--reason --dry-run` exits with 2. If a value
  really looks like an option, join the two: `--reason=--dry-run`.
- **The one exception is `grep`.** Without a match it exits with 1, as `grep` does, and prints no error.
- **A token the server does not accept** gets the answers of a visitor, often "not found". So when a
  command fails with HTTP 403 or 404, the CLI asks the server once about the token, and exits with 3 if
  that is the reason. If the command succeeds because the artifact is public, it exits with 0 and
  prints a warning on standard error.
- **A token that can only read** exits with 3 and `insufficient_scope` in a command that would change something. It is 0 if nothing
  has to change, and another code if the command stops for another reason first.
- **`token_not_admitted` also exits with 3,** but there is no `next`: the server's sign-in rules do not let this account in.
- **An accepted token without a personal account,** such as an operator's, exits with 1 and
  `personal_sign_in_required` where a command needs your own library, for example `folders list`.
- **In commands that need [extra powers](#administer-under-your-own-name),** a sign-in without the power exits with 3 and `insufficient_scope`, and a person without the
  role with 1 and `role_required`. If the powers ended or were revoked, it is 3 too. `administrator_required` with 1 means that
  the server accepts the token in `RESLOPE_TOKEN` but says neither, as servers from before the extra powers do. There,
  `login --allow` exits with 1 and `not_supported`.
- **`operation_in_progress` exits with 1.** The same publication is still being finished, so nothing changed
  meanwhile.
- **`push` exits with 5 if it saved the artifact but could not write `.reslope.json`.** The message says how
  to link a folder to it.

### Output for scripts and agents

With `--json`, standard output holds one JSON value or nothing. A command that exits with 5 prints what
was saved there. Progress, warnings, the command for the next page and the approval text of `login` go
to standard error as text. An error is one line of JSON on standard error, and always the last:

```json
{"error":{"code":"token_revoked","message":"error 404: site not found\nhttps://your-host.example does not accept …","next":"reslope login --base https://your-host.example"}}
```

- `code` is the server's code, or one of `failed`, `usage`, `no_server`, `connection` (see
  `reslope accounts`), `sign_in_required`, `personal_sign_in_required`, `token_unknown`, `token_rejected`, `token_not_admitted`, `forbidden`, `not_found`,
  `insufficient_scope`, `role_required`, `administrator_required`, `not_supported`, `other_account`, `other_powers`, `own_sign_in`, `invalid_file`, `changed_by_hand`, `unclear_block`, `unexpected_answer`, `sharing_would_change`, `artifact_deleted`, `already_owned`, `slug_taken`, `workspace_disabled`, `address_not_verified`, `not_ready`, `not_reachable`, `removal_blocked`, `conflict`, `rate_limited`, `reserved`, `passcode_required`, `wrong_passcode`, `link_unavailable` and `partly_done`. New codes can be added, so decide by the exit code first.
- `message` is the text you see without `--json`.
- `next` is a command that continues from here. It names the account or the server, and the tenant if you
  gave one, so it works the same after you switch connections. It is absent if there is no single one, and
  for a command that writes while `RESLOPE_TOKEN` is set. Then `message` says what to do.

**Every command as data:** `reslope help --json`, or `reslope help --json comments add` for one command or group. Each has its
`arguments` and `options` (with `choices` and `default`), a `description`, and:

| Field | Meaning |
| --- | --- |
| `changes` | `false`: it changes nothing on the server and nothing that is kept here. It can still write the file you ask for |
| `asks` | `true`: it can stop for a confirmation. `--yes` gives it |
| `power` | The [extra power](#administer-under-your-own-name) it uses, or `null`. `workspace list` also works without |

The global options and the exit codes are beside the list. `--help` with `--json` prints the text as `{"help": "…"}`. `--version` always prints the bare number, and `mcp` speaks its
own protocol.

### Development

Run these from `cli/`.

```bash
bun install
bun run typecheck
bun run test
bun run build
```

The executable loads `dist/`. Keep `test/fake-server.ts` in sync with API responses in
`/for-agents.md` for unit and contract tests. At the repository root run
`bun run generate:mcp-tools` to update `cli/src/mcp-tools.json` from server registrations. A test
checks the bundled catalog.

`test/cli-server.integration.test.ts` runs commands against a real server and a disposable database. It
is skipped unless you ask for it. At the repository root, with Docker running:

```bash
bun run --cwd apps/api build
RESLOPE_CLI_SERVER_TEST=1 bun --bun vitest run test/cli-server.integration.test.ts
```
