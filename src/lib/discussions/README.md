# Discussions

Everything a comment thread may show, accept or change. The web app, CLI, API and MCP all use it.

- **Access.** `DiscussionViewer` answers who may see what. A thread, image or person the viewer
  cannot reach looks the same as one that does not exist. The rules are in
  `src/lib/comments/permissions.ts`; `test/comment-permissions.test.ts` lists every outcome.
- **Evidence.** The quoted text comes from the stored file. A quote that is not in that file is
  dropped, and so is anything inside a form or a hidden element. Files the preview does not serve
  cannot be commented on.
- **Images.** An upload is recorded before its bytes are written. It belongs to its author until a
  message claims it, for at most seven days. A sweep removes what nobody can see any more.
- **Mentions.** Only people who can open the discussion now can be mentioned. Someone already
  mentioned stays when the comment is edited, and one message notifies a person once.

The module imports only its own files, the discussion contracts and the permission rules.
`src/lib/comments` passes in the database, storage, parsers and session, and
`npm run check:architecture` checks this.
