# Run a fitness club with friends

In Templates, search for **Saturday Club** and make a private copy. Everyone uses the same copy.
The creator can also ask a connected agent to do it.

> Make a private copy of Saturday Club using builtin-activity-club. Keep private entries separate. Change the goal to 15 minutes and the club time zone to Europe/Paris. Show me the sharing fields before I invite anyone.

The starter uses a single editable HTML file. A downloaded copy without Reslope opens a separate sample with fictional records. Its changes last for that visit. A signed-in copy starts empty.

## Join and play

1. Keep the main link private. In Share, choose **Can use app** and enter a friend's verified address. Send that person their invitation link. Make a fresh invitation for each friend. The server's sign-in policy still applies.
2. Open the invitation with that account and join. The club appears in the shared library. A player can save workouts without editing the app. Use **Pin** or [create a shortcut](../apps/web/README.md#install-an-artifact) to come back.
3. Record an activity. For strength training, enter a lift, weight, reps and rest time. **Complete set** starts the countdown. The signed-in web reader saves a local draft. Enabling alerts is optional. [Import from a device](WEARABLES.md) or keep logging by hand.
4. To compete, pick a nickname visible to the group. Under **My journal**, choose **Share result**. Review the sport, club date and minutes in Reslope. The group gets the approved summary, without the note or individual sets. **My data** in the reader lets you withdraw a result, export your records or delete them. The app code runs with your access, so use a creator you trust.
5. Each weekday with 20 or more shared minutes earns one stamp. Two shorter sessions can add up to a stamp. A late entry counts toward its original day in London. The most stamps wins, tied friends choose together and the next round starts Monday. Correcting an activity removes its score until you share it again.
6. Withdraw the results you want removed and export or delete your journal before leaving. Leaving ends your access. It does not erase your entries.

The starter is for a small group. The screen loads up to 40 profiles and the 1,000 most recent journal entries. Use the reader's export for older records. When a phone loses signal, keep the activity until the reader confirms it has synced. If another device changed the same activity, compare your draft with the journal before choosing which to keep.

## Log from chat

A player can connect their own [MCP client](MCP.md) and say “Log a 23-minute run in Saturday Club for Monday, 28 December 2026. Keep it private.” The agent finds the club and inspects its named actions. Both the browser and chat use the same personal collection.

```json
{
  "slug": "your-club",
  "name": "logWorkout",
  "input": { "id": "run-monday-am", "day": "2026-12-28", "sport": "Run", "minutes": 23 },
  "operation_key": "record-monday-am"
}
```

Pass this to `reslope_action_run`. On a lost reply, reuse the exact inputs and key. For a new activity use a new ID and key. Call `getProgress` for the journal or `getWorkout` with the ID for one activity. Check for existing records before importing the same session a second way. To share a result, call `reslope_data_personal` with `review`, show the player the preview and share only after they agree. They can also do it under **My data** in Reslope.

## Check a change before publishing

In the repository, run the following with Bun 1.5. The first command checks the built-in example. The second accepts two local JSON files containing capabilities or a declaration with a `capabilities` property.

```sh
bun scripts/check-shared-app.ts
bun scripts/check-shared-app.ts proposed.json previous.json
bun --bun vitest run test/activity-club-flow.test.ts
```

The checker applies the actual data rules to synthetic owner, player, peer and viewer identities. It checks the protection of declared journals and summaries, changes to actions and sharing fields, and old and new versions running together. It does not execute uploaded code or inspect real records. The flow test creates a disposable club, checks a forwarded invitation and retries an edit. It verifies that a private correction withdraws a score and that leaving cuts off access.

Also try the new page in a disposable private copy with synthetic entries. Save a draft, update the page and resume it. Try a correction from a second account and confirm that only the author can make it. Before a data migration, take a snapshot and check both page versions against the changed records. [Restoring a page does not restore data](ARTIFACT-DATA.md).
