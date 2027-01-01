# Wearable workouts

Open a signed-in app in the web reader and choose **More → Wearable data**.
Each person controls their own imports. No service credentials, scheduled connector or workspace setup is needed.

1. Unzip an Apple Health export on your device and choose its `export.xml`, or prepare a [CSV](#csv).
2. Choose **Import file** for a single import. Where available, **Connect file** remembers the file for future refreshes after you confirm the first import.
3. Check the workouts you want. Review the source, sport, start and minutes. Nothing is selected initially.
   Choose **Import selected** or **Connect and import**. Review one page of up to 50 workouts at a time.
4. When your export changes, choose **Refresh file** or select the updated file again. Confirm the workouts to save.

**Refresh file** reads the linked export on request. It does not contact a health service, generate a new export or run in the background.
Replace the file with your latest export first. If the file moved, access expired or you want to switch devices, choose **Reconnect file**.
One connection is active per person and app. The browser must support the File System Access picker and IndexedDB.
Private browsing, mobile browsers and insecure origins may lack these features. **Import file** works without a saved handle.
Manual logging in the app remains available independently.

## Privacy and disconnect

The reader processes the file locally. It sends only the selected summaries and a random connection ID for a linked file.
It never sends the file handle, filename, notes, route, heart rate or other health records.
The browser keeps the handle for this installation, app and account. Reopening the dialog checks access without opening the file.

Other readers and the app owner cannot directly read your personal document.
**Only import into an app you trust.** App code runs with your access when you open it.
The app and its future versions can read and copy the summaries, including to shared documents allowed by its rules.
The import itself publishes no scores. Review any separate journal or sharing actions in the app.

- **Disconnect** invalidates refresh across devices and forgets the local link. Other devices discard the stale handle
  when they next open these controls. Browser-level file permissions can also be removed in the browser's site settings.
- **Remove imports** clears the imported summaries. Disconnect separately to stop refresh.
  Already accepted journal entries, shared results, previous snapshots and copies made by app code can remain.
- If a save cannot be confirmed, reload the controls and check the current state before retrying.
  A stale import cannot overwrite a newer disconnect. If you no longer have app access, clear the browser's site data to remove local handles.

## CSV

Use UTF-8 with a header and three unquoted fields. For example, this fictional row describes a 23-minute run.

```csv
sport,start,minutes
running,2026-01-14T14:15:00Z,23
```

Supported sports are `running`, `walking`, `cycling`, `swimming`, `hiking`, `rowing`, `strength`, `yoga` and `other`.
Include seconds and a time zone such as `Z` or `+01:00`. Durations must be positive and round to at most 10,080 minutes.
The reader rounds to the nearest minute with a minimum of one minute.
It accepts up to 4 MiB of CSV or 2 GiB of uncompressed Apple Health XML, with up to 50,000 distinct starts per file.
Only direct `Workout` records in `HealthData` are imported. Unrecognized Apple workout types map to Other.
Invalid or incomplete files are rejected before saving.

## App integration

Declare `{"db":{},"user":{}}`. Both the displayed and current versions must grant read and write access to
`data/users/<viewerId>/wearables`. The reader checks the signed-in identity using the existing
[artifact data API](ARTIFACT-DATA.md). No profile or email scope is required.

```js
const user = await window.reslope.use("user");
const db = await window.reslope.use("db");
const id = await user?.id();
if (db && id) {
  const stop = db.doc("data/users/" + id + "/wearables").onSnapshot(snapshot => {
    const workouts = snapshot.data()?.activities ?? [];
    reviewImports(workouts);
  });
}
```

Treat this document as reader-managed. It contains `link` (a random ID or `null`) and `activities` (up to 1,200 summaries, newest first).
The ID alone cannot access a file. Each summary has these fields.

| Field | Value |
| --- | --- |
| `id` | `"wearable-" + Date.parse(start)` in UTC milliseconds |
| `source` | `apple-health` or `csv` |
| `sport` | Run, Walk, Cycle, Swim, Hike, Row, Strength, Yoga or Other |
| `start` | UTC ISO date and time |
| `minutes` | Positive whole minutes |

An exact start instant identifies one workout across sources. A corrected duration replaces the earlier value.
For simultaneous workouts the last row wins. A changed start produces a different ID.
Missing rows never erase existing imports. Keep the same ID when accepting a workout into a journal and check existing
entries before scoring. A manual log with a different ID needs separate reconciliation.

The reader uses conditional document writes. HTTP and MCP clients can read their own summaries with the existing
`get` operation and the same permissions. Browser file access and consent are local to the person using the reader.
