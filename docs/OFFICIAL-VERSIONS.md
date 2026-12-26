# Official versions

An artifact always has a latest version. You can also mark one version as official, for example the
report your team has reviewed. Later uploads move the latest version and leave the official one alone.

Marking a version changes no files, does not roll back and gives nobody access. An artifact with an
official version is no longer a draft.

## Who can do what

The owner, administrators and permanent editors can set and clear the official version. People with an
edit link cannot. Everyone who can read the artifact can open its latest and its official version. A
share link fixed to one version still opens only that version.

## In the browser

- Tick **Set as official version after uploading** when you upload a new version in the reader. For a
  version that is already there, use `reslope versions official`.
- `/s/<slug>?version=<id>` opens one version and stays on it. The address without `version` shows the
  latest.
- You can edit the official version. Saving creates a new version and leaves the official one unchanged.

## HTTP

| Request | Body |
| --- | --- |
| `GET /api/v1/artifacts/<slug>/official` | |
| `PUT /api/v1/artifacts/<slug>/official` | `{"versionId": "…", "expectedRevision": 3}` |
| `DELETE /api/v1/artifacts/<slug>/official` | `{"expectedRevision": 3}` |

`expectedRevision` is optional. With it, the change fails with 409 when someone else changed the
official version first. Managers get the current number as `officialRevision`.

You can also publish and mark in one step. Send `official: true` with `POST /api/v1/artifacts`,
`POST /api/v1/artifacts/<slug>/versions` or `POST /api/v1/uploads/<id>/commit`. If the upload fails, the old
official version stays.

## Agents

| MCP | CLI |
| --- | --- |
| `official: true` on `reslope_publish` or `reslope_update` | `--official` on `reslope publish` or `reslope update` |
| `reslope_set_official` | `reslope versions official <slug> <version-id>` |
| `reslope_clear_official` | `reslope versions official <slug> --clear` |
