# `reslope.json`

An optional file at the top of an artifact's folder. It says what the artifact is called and what it needs, and it travels with the files. Download the folder, upload it to another server, and it works the same there.

A simple page doesn't need it.

```json
{
  "name": "Team board",
  "icon": "img/icon.svg",
  "capabilities": { "db": { "rules": [{ "path": "votes", "write": "admin" }] } },
  "hosts": ["api.example.com"]
}
```

| Field | What it does |
| --- | --- |
| `name` | The title of a new artifact, up to 120 characters. A title you give when publishing wins. Later versions don't rename the artifact. |
| `icon` | The path of a PNG, SVG, WebP or JPEG file in the folder. At most 2 MB, best square. The library shows it beside a pinned artifact, and a [site](SITES.md#the-icon-in-the-browser-tab) in the browser tab. A file that cannot be drawn gives no icon. |
| `capabilities` | The [capabilities](ARTIFACT-RUNTIME.md#ask-for-a-capability) of this version, in the same format as in a request |
| `hosts` | Host names the page contacts, up to 50. A note for readers of the file: Reslope neither blocks other hosts nor shows the list yet. |

All fields are optional, and unknown ones are ignored. The file can have up to 64 KB. If it is not valid, the version is refused and the message names the field.

## Capabilities

- **One source.** If the file has `capabilities`, a request can't declare different ones. Change the file instead. Without `capabilities` in the file, everything works as before: the request declares them, and a version that leaves them out keeps the last ones.
- **Same rights.** Only the owner and editors can change them. A viewer who may edit content can change the rest of the file. A page that saves itself can't change them either.
- **Same approval.** The owner still approves each [connector](LIVE-ARTIFACTS.md) and enters its key on every server.

## Not the same as `.reslope.json`

The hidden `.reslope.json` belongs to `reslope push` and `reslope pull`. It links your local folder to one artifact on one server and is never uploaded.
