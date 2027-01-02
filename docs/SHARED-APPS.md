# Run an app with a group

One artifact can serve a whole group. Each person keeps private records, chooses what to share and never needs editing rights.
Any app that declares `user` and `db.sharing` works this way. The **Saturday Club** template is a complete example, with an activity log and a weekly standing.

In Templates, search for **Saturday Club** and make a private copy. Everyone uses the same copy.
The creator can also ask a connected agent to do it.

> Make a private copy of Saturday Club using builtin-activity-club. Keep private entries separate. Change the club time zone to Europe/Paris. Show me the sharing fields before I invite anyone.

The starter uses a single editable HTML file. A downloaded copy without Reslope opens a separate sample with fictional records. Its changes last for that visit. A signed-in copy starts empty.

## Join and take part

1. Keep the main link private. In Share, choose **Can use app** and enter a participant's verified address. Send that person their invitation link. Make a fresh invitation for each person. The server's sign-in policy still applies.
2. Open the invitation with that account and join. The app appears in the shared library. A participant can save records without editing the app. Use **Pin** or [create a shortcut](../apps/web/README.md#install-an-artifact) to come back.
3. Add a record. The signed-in web reader saves a local draft. If the app schedules [alerts](ARTIFACT-RUNTIME.md#app-alerts), each person chooses whether to turn them on.
4. To share a result, use the app's share button, **Share result** in Saturday Club. Review the exact fields in Reslope. The group gets the approved summary without the rest of the record. **My data** in the reader lets you withdraw a result, export your records or delete them. The app code runs with your access, so use a creator you trust.
5. Correcting a record removes its shared summary until you share it again.
6. Withdraw the results you want removed and export or delete your records before leaving. Leaving ends your access. It does not erase your entries.

The starter is for a small group. The screen loads up to 40 profiles and the 1,000 most recent entries. Use the reader's export for older records. When a phone loses signal, keep the entry until the reader confirms it has synced. If another device changed the same entry, compare your draft with the saved one before choosing which to keep.

## Add a record from chat

A participant can connect their own [MCP client](MCP.md) and ask it to add a private record. The agent finds the app and inspects its [named actions](ARTIFACT-DATA.md#named-actions). Both the browser and chat use the same personal collection. In Saturday Club the action is `logWorkout`.

```json
{
  "slug": "your-club",
  "name": "logWorkout",
  "input": { "id": "walk-monday-am", "day": "2026-12-28", "sport": "Walk", "minutes": 23 },
  "operation_key": "record-monday-am"
}
```

Pass this to `reslope_action_run`. On a lost reply, reuse the exact inputs and key. For a new record use a new ID and key. Look for existing records with the app's list action, here `getProgress`, before adding the same one a second way. To share a result, call `reslope_data_personal` with `review`, show the participant the preview and share only after they agree. They can also do it under **My data** in Reslope.

## Check a change before publishing

In the repository, run the following with Bun 1.5. The first command checks the built-in example. The second accepts two local JSON files containing capabilities or a declaration with a `capabilities` property.

```sh
bun scripts/check-shared-app.ts
bun scripts/check-shared-app.ts proposed.json previous.json
bun --bun vitest run test/activity-club-flow.test.ts
```

The checker applies the actual data rules to synthetic owner, participant, peer and viewer identities. It checks the protection of declared personal records and summaries, changes to actions and sharing fields, and old and new versions running together. It does not execute uploaded code or inspect real records. The flow test creates a disposable app, checks a forwarded invitation and retries an edit. It verifies that a private correction withdraws a summary and that leaving cuts off access.

Also try the new page in a disposable private copy with synthetic entries. Save a draft, update the page and resume it. Try a correction from a second account and confirm that only the author can make it. Before a data migration, take a snapshot and check both page versions against the changed records. [Restoring a page does not restore data](ARTIFACT-DATA.md).
