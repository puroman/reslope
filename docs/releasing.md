# Releasing

A tag `vX.Y.Z` on `main` publishes the release. Nobody has to wait for it, press a button or paste notes.

## Make a release

1. **Prepare it** in a PR into `dev`. This joins the files in `changelog/` into a section and sets the version everywhere:

   ```sh
   bun run changelog X.Y.Z YYYY-MM-DD "What the release is about."
   ```

   Read the section as a whole and put the entries that matter most first. It becomes the text of the release.

2. **Bring it to `main`** with a [promotion](CI.md#merging-into-main). To start one now: `gh workflow run promote.yml --ref main`.
3. **Tag the commit on `main`** once its push run is green:

   ```sh
   git fetch origin main && git tag -a vX.Y.Z origin/main -m "Reslope X.Y.Z" && git push origin vX.Y.Z
   ```

## What the tag does

[Desktop app for a release](../.github/workflows/desktop-release.yml) runs five jobs:

| Job | What it does |
| --- | --- |
| `check` | Stops in seconds if the tag is not on `main`, has another version than the code, or has no section in the changelog |
| `build` | Builds and tests the app on macOS, Windows and Linux (x64 and arm64). One that fails does not stop the others |
| `sign` | Signs the Mac app, has Apple check it, and starts the signed app |
| `gather` | Checks that all files are there, and writes `SHA256SUMS` and `releases.json` |
| `publish` | Compares each uploaded file with the built one, publishes with the notes, then looks for the files and the update list as people find them |

A release has the disk image and ZIP for macOS, two `.deb` packages, the installer for Windows, `SHA256SUMS` and `releases.json`.
Installed apps read `releases.json` in the latest release. An older version that is published later does not become the latest one.

## When something fails

| What happens | What is tried again by itself |
| --- | --- |
| A test misses its time | That test, twice |
| `hdiutil` says the disk is busy | The disk image, up to 5 times |
| Apple does not answer | The same file after 15 minutes, 3 times in all. If Apple refuses it, the job stops and shows Apple's reasons |
| A job fails | [Retry a release](../.github/workflows/release-retry.yml) starts only the failed jobs, up to twice. Finished builds stay |

If it still fails, read why with `gh run view <run> --log-failed`. Then use one of these. Both are safe to repeat:

```sh
# Only the failed jobs, within a day of the build. GitHub deletes the files between the jobs after that.
gh run rerun <run> --failed
# Everything, for a tag from any time.
gh workflow run desktop-release.yml --ref main -f tag=vX.Y.Z
```

- **Nothing is published yet:** the run replaces what an earlier one has left.
- **It is published:** the run ends well and changes nothing.
- **The code is wrong:** fix it and release the next version. Never move a tag after people have started using it.

To try the signing without a release: `gh workflow run desktop-release.yml --ref main -f rehearse=true`.

## Check a release

```sh
gh release view vX.Y.Z --json isDraft,assets --jq '.isDraft, .assets[].name'
curl -fsSL https://github.com/puroman/reslope/releases/latest/download/releases.json
```

## What the tag does not publish

- **Servers.** There is no image in a registry. Each server builds its own from a commit: [one machine](../SELFHOST.md) or [production](../DEPLOY.md). `GET /api/v1/instance` names the version it runs as `release`.
- **Command line.** It is not on npm. The desktop app brings it along, or you [build it from the source](../cli/README.md).
- **Phone app.** It is [not released](PHONE.md).
